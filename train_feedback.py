"""Offline RotorSound research trainer. Never uploads data or updates the app.

Run with private, real-flight exports, not demo data or public repo fixtures.
Uses timestamp annotations as weak labels, not measured aerodynamic truth.
Requires NumPy and scikit-learn in the research environment only.
"""
import argparse
import hashlib
import json
from pathlib import Path
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

HZ = 10
HISTORY = (3, 8, 15, 30)
COLS = ["logSeconds", "throttle", "roll", "pitch", "yaw", "armed"]

def features_for_run(x, h):
    """Causal stick-history features. Called separately for each armed segment."""
    throttle, roll, pitch, yaw = x.T
    axes = x[:, 1:]
    relative = throttle / h
    deficit = np.clip(1 - relative ** 2, 0, 1)
    names = ["throttle", "relative_throttle", "thrust_deficit", "roll", "pitch", "yaw"]
    parts = [throttle[:, None], relative[:, None], deficit[:, None], axes]
    base = np.column_stack([throttle, deficit, np.abs(axes)])
    def rolling(a, n):
        p = np.concatenate([np.repeat(a[:1], n - 1, axis=0), a], axis=0)
        cs = np.concatenate([np.zeros((1, a.shape[1])), np.cumsum(p, axis=0)], axis=0)
        return (cs[n:] - cs[:-n]) / n
    for n in HISTORY:
        parts.append(rolling(base, n))
        names.extend([f"{k}_mean_{n}ticks" for k in ["throttle", "deficit", "abs_roll", "abs_pitch", "abs_yaw"]])
    for n in (2, 5, 10):
        prev = np.maximum(0, np.arange(len(x)) - n)
        parts.append(x - x[prev])
        names.extend([f"{k}_change_{n}ticks" for k in ["throttle", "roll", "pitch", "yaw"]])
    return np.column_stack(parts), names

def load_record(path):
    obj = json.loads(Path(path).read_text())
    if obj.get("format") != "RotorSound-training" or obj.get("version") != 1:
        raise ValueError("not a v1 training export")
    if obj.get("source") != "user-flight":
        raise ValueError("demo/synthetic data excluded")
    log = obj["log"]
    if log["columns"] != COLS:
        raise ValueError("unexpected feature schema")
    x = np.asarray(log["samples"], dtype=float)
    if x.ndim != 2 or x.shape[1] != 6 or len(x) < 20 or not np.isfinite(x).all():
        raise ValueError("invalid or insufficient samples")
    t = x[:, 0]
    if t[0] < 0 or t[-1] > 3600 or (np.diff(t) <= 0).any():
        raise ValueError("invalid log times")
    if ((x[:, 1] < 0) | (x[:, 1] > 1)).any() or (np.abs(x[:, 2:5]) > 1).any() or not np.isin(x[:, 5], [0, 1]).all():
        raise ValueError("invalid normalized controls")
    digest = hashlib.sha256(x.astype("<f8").tobytes()).hexdigest()
    ann = obj["annotations"]
    if ann["timebase"] != "video-seconds": raise ValueError("unknown annotation timebase")
    offset = float(ann["offsetMs"]) / 1000
    if not np.isfinite(offset) or abs(offset) > 5: raise ValueError("invalid offset")
    confirmed = np.asarray(ann["confirmed"], dtype=float)
    rejected = np.asarray(ann["rejected"], dtype=float)
    reviewed = np.asarray(ann["reviewRangeVideo"], dtype=float)
    if reviewed.shape != (2,) or not np.isfinite(reviewed).all() or reviewed[0] < 0 or reviewed[1] < reviewed[0]:
        raise ValueError("invalid review window")
    for m in (confirmed, rejected):
        if m.ndim != 1 or not np.isfinite(m).all() or ((m < reviewed[0]) | (m > reviewed[1])).any():
            raise ValueError("invalid marker time")
    # Resample no faster than normal EdgeTX capture. Hold arm state and mask
    # missing intervals instead of fabricating labels or crossing gaps.
    grid = np.arange(0, t[-1] + 1e-8, 1 / HZ)
    idx = np.clip(np.searchsorted(t, grid, side="right") - 1, 0, len(t)-1)
    nxt = np.minimum(idx + 1, len(t)-1)
    valid = ((grid-t[idx]) <= .20) & (x[idx, 5] > 0) & ((x[nxt, 5] > 0) | (grid == t[idx])) & ((t[nxt]-t[idx]) <= .5)
    data = np.column_stack([np.interp(grid, t, x[:, j]) for j in range(1,5)])
    h = float(obj["automatic"]["reference"])
    if not np.isfinite(h) or not .15 <= h <= .80: raise ValueError("invalid reference")
    video = grid - offset
    in_review = (video>=reviewed[0]) & (video<=reviewed[1])
    valid &= in_review
    # Weak labels: a confirmed time is approximate, so train a narrow positive
    # region, exclude nearby uncertain margins, and use explicit rejects.
    # Only a reviewed interval supplies other negatives. Unknown = -1.
    def near(markers, margin):
        hit = np.zeros(len(grid), dtype=bool)
        for m in markers: hit |= np.abs(video-m)<=margin
        return hit
    positive = near(confirmed, .45)
    ambiguous = near(confirmed, 1.25)
    # Protect the full automatic window of a nearby positive annotation from
    # accidental negative labels. An approximate user marker is not an exact onset.
    for event in obj.get("automatic", {}).get("events", []):
        start,end,peak=(float(event[k])-offset for k in ("start","end","peak"))
        if np.any(((confirmed>=start-.65)&(confirmed<=end+.65))|(np.abs(confirmed-peak)<=1)):
            ambiguous |= (video>=start-.15)&(video<=end+.15)
    explicit_negative = near(rejected, .40)
    labels = np.full(len(grid), -1, dtype=int)
    if ann.get("reviewed") is True: labels[in_review & ~ambiguous] = 0
    labels[explicit_negative & ~ambiguous] = 0
    labels[positive & ~explicit_negative] = 1
    labels[positive & explicit_negative] = -1
    # Derive histories from all valid armed samples including the preceding
    # context, but restrict labels to the actual reviewed video interval.
    context = ((grid-t[idx]) <= .20) & (x[idx,5]>0) & ((t[nxt]-t[idx]) <= .5) & ((x[nxt,5]>0)|(grid==t[idx]))
    cuts = np.flatnonzero(np.diff(np.r_[False,context,False].astype(int)))
    points=[]; target=[]; names=None
    for a,b in zip(cuts[::2],cuts[1::2]):
        if b-a<3: continue
        f,names = features_for_run(data[a:b],h)
        keep = valid[a:b] & (labels[a:b]>=0)
        points.append(f[keep]);target.append(labels[a:b][keep])
    if not points or not sum(len(p) for p in points):
        raise ValueError("no usable reviewed or explicitly labeled samples")
    return digest,np.vstack(points),np.concatenate(target),names,len(confirmed)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files",nargs="+",type=Path,help="Private v1 training JSON exports")
    parser.add_argument("--output",type=Path,help="Optional research candidate JSON; never copied into app")
    args=parser.parse_args()
    records={}
    for path in args.files:
        try:
            digest,x,y,names,count=load_record(path)
        except (ValueError, KeyError, TypeError, OSError) as exc:
            print(f"Skipped {path.name}: {exc}")
            continue
        if digest in records:
            print(f"Duplicate stick log: using last export {path.name}")
        records[digest]=(x,y,names,count)
    if len(records)<5 or sum(v[3] for v in records.values())<10:
        parser.error("Need at least 5 distinct labeled flights and 10 confirmed markers for a preliminary fit (10–20+ flights recommended).")
    X=np.vstack([v[0] for v in records.values()]);Y=np.concatenate([v[1] for v in records.values()])
    G=np.concatenate([np.repeat(i,len(v[1])) for i,v in enumerate(records.values())])
    names=next(iter(records.values()))[2]
    if len(np.unique(Y))<2 or len(np.unique(G[Y==1]))<2 or len(np.unique(G[Y==0]))<2:
        parser.error("Need both positive and negative labels across multiple distinct flights.")
    def model():return make_pipeline(StandardScaler(),LogisticRegression(C=.1,class_weight="balanced",max_iter=2000))
    predictions=np.full(len(Y),np.nan)
    for tr,te in GroupKFold(n_splits=min(5,len(records))).split(X,Y,G):
        if len(np.unique(Y[tr]))<2: parser.error("A held-out split has insufficient classes; collect more independent flights.")
        estimator=model();estimator.fit(X[tr],Y[tr]);predictions[te]=estimator.predict_proba(X[te])[:,1]
    metrics={"flights":len(records),"labeled_samples":len(Y),"positive_samples":int(Y.sum()),
             "positive_fraction":float(Y.mean()),"held_out_flight_roc_auc":float(roc_auc_score(Y,predictions)),
             "held_out_flight_average_precision":float(average_precision_score(Y,predictions))}
    print(json.dumps(metrics,indent=2))
    if args.output:
        m=model();m.fit(X,Y);scale,lr=m.steps[0][1],m.steps[1][1]
        candidate={"format":"RotorSound-research-candidate","version":1,"deployable":False,"sampleRate":HZ,
                   "features":names,"mean":scale.mean_.tolist(),"scale":scale.scale_.tolist(),
                   "weights":lr.coef_[0].tolist(),"intercept":float(lr.intercept_[0]),"metrics":metrics,
                   "warning":"Weak timestamp labels; class-balanced scores are not calibrated probabilities. Independent event/timing and audio tests required before deployment."}
        args.output.write_text(json.dumps(candidate,indent=2))
        print("Research candidate written. The published detector was NOT changed.")

if __name__=="__main__":main()
