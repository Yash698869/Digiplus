import argparse
import json
import os
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
KPI_PATH = ROOT / "data" / "kpi_5min.csv"
CELLS_PATH = ROOT / "data" / "cells.csv"
MAINT_PATH = ROOT / "data" / "maintenance.csv"


def env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes")


def parse_bool_str(val: str) -> bool:
    s = str(val).strip().lower()
    if s in ("1", "true", "yes"):
        return True
    if s in ("0", "false", "no"):
        return False
    raise argparse.ArgumentTypeError(f"Invalid boolean value: {val}")


def parse_config():
    p = argparse.ArgumentParser(description="Independent pandas oracle")
    p.add_argument("--extra", action="append", default=[], help="Extra CSV file(s) to concatenate before dedup")
    p.add_argument("--watermark-min", type=float, default=float(os.environ.get("WATERMARK_MIN", 125)))
    p.add_argument("--gb-bytes", type=float, default=float(os.environ.get("GB_BYTES", 1e9)))
    p.add_argument("--dedup-keep", type=str, default=os.environ.get("DEDUP_KEEP", "highest_seq"))
    p.add_argument("--down-avail-max", type=float, default=float(os.environ.get("DOWN_AVAIL_MAX_SEC", 0)))
    p.add_argument("--full-avail-sec", type=float, default=float(os.environ.get("FULL_AVAIL_SEC", 300)))
    p.add_argument("--incident-min-intervals", type=int, default=int(os.environ.get("INCIDENT_MIN_INTERVALS", 2)))
    p.add_argument("--incident-half-open", type=parse_bool_str, default=env_bool("INCIDENT_HALF_OPEN", True))
    p.add_argument("--incident-end", type=str, default=os.environ.get("INCIDENT_END", ""))
    p.add_argument("--merge-touching", type=parse_bool_str, default=env_bool("MERGE_TOUCHING", False))
    p.add_argument("--boundary-inclusive", type=parse_bool_str, default=env_bool("BOUNDARY_INCLUSIVE", True))
    p.add_argument("--prb-scale-alpha", type=float, default=float(os.environ.get("PRB_SCALE_ALPHA", 1)))
    p.add_argument("--prb-scale-bravo", type=float, default=float(os.environ.get("PRB_SCALE_BRAVO", 1)))
    p.add_argument("--prb-scale-charlie", type=float, default=float(os.environ.get("PRB_SCALE_CHARLIE", 100)))
    p.add_argument("--busy-fraction", type=float, default=float(os.environ.get("BUSY_FRACTION", 0.5)))
    p.add_argument("--sleep-ratio", type=float, default=float(os.environ.get("SLEEP_RATIO", 0.05)))
    p.add_argument("--sleep-max-rrc", type=float, default=float(os.environ.get("SLEEP_MAX_RRC", 1)))
    p.add_argument("--sleep-max-call-attempts", type=float, default=float(os.environ.get("SLEEP_MAX_CALL_ATTEMPTS", 1)))
    p.add_argument("--sleep-min-avail-ratio", type=float, default=float(os.environ.get("SLEEP_MIN_AVAIL_300_RATIO", 0.98)))
    p.add_argument("--sleep-max-missing", type=int, default=int(os.environ.get("SLEEP_MAX_MISSING_PER_DAY", 15)))
    p.add_argument("--sleep-min-baseline", type=float, default=float(os.environ.get("SLEEP_MIN_BASELINE_VOL", 1000)))
    p.add_argument("--sleep-min-run", type=int, default=int(os.environ.get("SLEEP_MIN_RUN_INTERVALS", 12)))
    p.add_argument("--sleep-max-day1-overlap", type=float, default=float(os.environ.get("SLEEP_MAX_DAY1_OVERLAP_FRAC", 0.25)))

    args = p.parse_args()
    if args.incident_end in ("last_ts", "closed"):
        args.incident_half_open = False
    elif args.incident_end in ("half_open", "plus5m"):
        args.incident_half_open = True
    return args


def compute_a3(kpi: pd.DataFrame, maint: pd.DataFrame, cfg):
    downs = kpi[kpi["avail_sec"] <= cfg.down_avail_max][["cell_id", "site_id", "ts_dt"]].copy()
    if downs.empty:
        return {"total": 0, "planned": 0, "unplanned": 0}

    gap = downs.groupby("cell_id")["ts_dt"].diff()
    downs["run_id"] = (gap != pd.Timedelta(minutes=5)).groupby(downs["cell_id"]).cumsum()

    runs = (
        downs.groupby(["cell_id", "site_id", "run_id"], as_index=False)
        .agg(start=("ts_dt", "min"), last=("ts_dt", "max"), count=("ts_dt", "size"))
    )
    runs = runs[runs["count"] >= cfg.incident_min_intervals].copy()
    if runs.empty:
        return {"total": 0, "planned": 0, "unplanned": 0}

    runs["end"] = runs["last"] + (pd.Timedelta(minutes=5) if cfg.incident_half_open else pd.Timedelta(0))

    merged = []
    for site_id, grp in runs.sort_values(["site_id", "start", "end"]).groupby("site_id"):
        cur_start = None
        cur_end = None
        for row in grp.itertuples(index=False):
            if cur_start is None:
                cur_start, cur_end = row.start, row.end
            else:
                overlaps = row.start <= cur_end if cfg.merge_touching else row.start < cur_end
                if overlaps:
                    if row.end > cur_end:
                        cur_end = row.end
                else:
                    merged.append((site_id, cur_start, cur_end))
                    cur_start, cur_end = row.start, row.end
        if cur_start is not None:
            merged.append((site_id, cur_start, cur_end))

    m = maint.copy()
    ist_offset = pd.Timedelta(hours=5, minutes=30)
    m["win_start"] = (
        pd.to_datetime(m["start_ist"], format="%Y-%m-%d %H:%M") - ist_offset
    ).dt.tz_localize("UTC")
    m["win_end"] = (
        pd.to_datetime(m["end_ist"], format="%Y-%m-%d %H:%M") - ist_offset
    ).dt.tz_localize("UTC")

    planned = 0
    unplanned = 0
    for site_id, inc_start, inc_end in merged:
        site_wins = m[m["site_id"] == site_id]
        if cfg.boundary_inclusive:
            is_planned = bool(((site_wins["win_start"] <= inc_start) & (inc_end <= site_wins["win_end"])).any())
        else:
            is_planned = bool(((site_wins["win_start"] < inc_start) & (inc_end < site_wins["win_end"])).any())
        if is_planned:
            planned += 1
        else:
            unplanned += 1

    return {"total": len(merged), "planned": planned, "unplanned": unplanned}


def compute_a5(kpi: pd.DataFrame, cfg):
    net_med = kpi.groupby("ts_dt")["volume"].median()
    peak_med = net_med.max()
    busy_ts = set(net_med[net_med >= cfg.busy_fraction * peak_med].index)

    busy = kpi[(kpi["status"] == "active") & (kpi["ts_dt"].isin(busy_ts))].copy()
    busy["cluster_med"] = busy.groupby(["cluster", "ts_dt"])["volume"].transform("median")
    busy["peer_ratio"] = busy["volume"] / busy["cluster_med"].replace(0, pd.NA)
    busy["day"] = busy["ts_dt"].dt.date
    busy["tod"] = busy["ts_dt"].dt.strftime("%H:%M:%S")

    days = sorted(busy["day"].unique())
    day1, day2 = days[0], days[1]

    d1_lookup = busy[busy["day"] == day1].set_index(["cell_id", "tod"])["peer_ratio"]
    d2 = busy[busy["day"] == day2].sort_values(["cell_id", "ts_dt"]).copy()

    # Day 2 availability filter per cell
    d2_all = kpi[kpi["ts_dt"].dt.date == day2]
    d2_counts = d2_all.groupby("cell_id").agg(
        present=("avail_sec", "size"),
        full=("avail_sec", lambda s: int((s == cfg.full_avail_sec).sum())),
    )

    suspects = []
    near_misses = []

    for cell_id, grp in d2.groupby("cell_id", sort=False):
        if cell_id in d2_counts.index:
            cnt = d2_counts.loc[cell_id]
            if cnt["present"] == 0 or (cnt["full"] / cnt["present"]) < cfg.sleep_min_avail_ratio:
                continue

        silent_mask = (
            (grp["volume"] == 0)
            & (grp["avail_sec"] == cfg.full_avail_sec)
            & (grp["rrc_conn"] <= cfg.sleep_max_rrc)
            & (grp["call_attempts"] <= cfg.sleep_max_call_attempts)
        )
        ts_vals = grp["ts_dt"].tolist()
        sil_vals = silent_mask.tolist()
        tod_vals = grp["tod"].tolist()

        best_len = 0
        best_start_idx = -1
        best_end_idx = -1
        cur_len = 0
        cur_start_idx = -1
        prev_ts = None

        for idx, (ts_val, is_sil) in enumerate(zip(ts_vals, sil_vals)):
            consecutive_5m = prev_ts is not None and (ts_val - prev_ts) == pd.Timedelta(minutes=5)
            if is_sil:
                if cur_len > 0 and consecutive_5m:
                    cur_len += 1
                else:
                    cur_len = 1
                    cur_start_idx = idx
                if cur_len > best_len:
                    best_len = cur_len
                    best_start_idx = cur_start_idx
                    best_end_idx = idx
            else:
                cur_len = 0
            prev_ts = ts_val

        if best_len >= cfg.sleep_min_run:
            win_tods = tod_vals[best_start_idx : best_end_idx + 1]
            d1_ratios = [
                float(d1_lookup.loc[(cell_id, t)])
                for t in win_tods
                if (cell_id, t) in d1_lookup.index and pd.notna(d1_lookup.loc[(cell_id, t)])
            ]
            d1_mean_ratio = sum(d1_ratios) / len(d1_ratios) if d1_ratios else 0.0
            win_str = (
                f"{ts_vals[best_start_idx].strftime('%H:%M')}.."
                f"{(ts_vals[best_end_idx] + pd.Timedelta(minutes=5)).strftime('%H:%M')}"
            )
            entry = {
                "cell_id": cell_id,
                "run_len": best_len,
                "window_utc": win_str,
                "d1_mean_peer_ratio": round(d1_mean_ratio, 4),
            }
            if d1_mean_ratio >= cfg.sleep_ratio:
                suspects.append(entry)
            else:
                near_misses.append(entry)
        elif best_len >= 3:
            near_misses.append(
                {
                    "cell_id": cell_id,
                    "run_len": best_len,
                    "window_utc": "-",
                    "d1_mean_peer_ratio": None,
                }
            )

    suspects.sort(key=lambda x: (-x["run_len"], x["cell_id"]))
    near_misses.sort(key=lambda x: (-x["run_len"], x["cell_id"]))
    return suspects, near_misses


def main():
    cfg = parse_config()
    kpi = pd.read_csv(KPI_PATH)
    for extra_path in cfg.extra:
        p = Path(extra_path)
        if not p.is_absolute():
            p = ROOT / p
        extra_df = pd.read_csv(p)
        kpi = pd.concat([kpi, extra_df], ignore_index=True)
    cells = pd.read_csv(CELLS_PATH, usecols=["cell_id", "site_id", "cluster", "vendor", "status"])
    maint = pd.read_csv(MAINT_PATH)

    # R1: dedup according to dedup_keep
    dedup_mode = cfg.dedup_keep.lower()
    if dedup_mode == "highest_seq":
        kpi = kpi.sort_values("ingest_seq", kind="mergesort")
        kpi = kpi.drop_duplicates(subset=["cell_id", "ts"], keep="last")
    elif dedup_mode == "lowest_seq":
        kpi = kpi.sort_values("ingest_seq", kind="mergesort")
        kpi = kpi.drop_duplicates(subset=["cell_id", "ts"], keep="first")
    elif dedup_mode == "first":
        kpi = kpi.drop_duplicates(subset=["cell_id", "ts"], keep="first")
    elif dedup_mode == "last":
        kpi = kpi.drop_duplicates(subset=["cell_id", "ts"], keep="last")

    # Sort by (cell_id, ts)
    kpi["ts_dt"] = pd.to_datetime(kpi["ts"], utc=True)
    kpi = kpi.sort_values(["cell_id", "ts_dt"], kind="mergesort").reset_index(drop=True)

    # R3: volume per cell
    diff = kpi.groupby("cell_id", sort=False)["dl_bytes_total"].diff()
    is_restart = diff < 0
    volume = diff.copy()
    volume[diff.isna()] = 0.0
    volume[is_restart] = kpi.loc[is_restart, "dl_bytes_total"].astype("float64")
    kpi["volume"] = volume

    # Join cell metadata
    kpi = kpi.merge(cells, on="cell_id", how="left")

    # R7: PRB scaled by vendor, ignore NaN
    prb = kpi["prb_util"].astype("float64").copy()
    prb[kpi["vendor"] == "ALPHA"] *= cfg.prb_scale_alpha
    prb[kpi["vendor"] == "BRAVO"] *= cfg.prb_scale_bravo
    prb[kpi["vendor"] == "CHARLIE"] *= cfg.prb_scale_charlie

    a1_rows = int(len(kpi))
    total_bytes = float(volume.sum())
    a2_gb_exact = total_bytes / cfg.gb_bytes
    a2_gb_2dp = f"{a2_gb_exact:.2f}"
    a4_prb_exact = float(prb.mean(skipna=True))
    a4_prb_2dp = f"{a4_prb_exact:.2f}"
    restarts = int(is_restart.sum())

    a3 = compute_a3(kpi, maint, cfg)
    a5_suspects, a5_near_misses = compute_a5(kpi, cfg)
    a5_ids = sorted(s["cell_id"] for s in a5_suspects)

    print("=== PANDAS ORACLE ===")
    print(f"A1 (row count)          : {a1_rows}")
    print(f"A2 (volume / gb_bytes)  : {a2_gb_2dp} (exact bytes={total_bytes:.0f}, exact={a2_gb_exact:.12f})")
    print(f"A3 (incidents)          : total={a3['total']}, planned={a3['planned']}, unplanned={a3['unplanned']}")
    print(f"A4 (mean PRB, 2dp)      : {a4_prb_2dp} (exact={a4_prb_exact:.12f})")
    print(f"Restarts                : {restarts}")
    print(f"A5 suspects ({len(a5_suspects)})         : {a5_ids}")
    for s in a5_suspects:
        print(f"  - {s['cell_id']}: run={s['run_len']} ({s['window_utc']} UTC), d1_peer_ratio={s['d1_mean_peer_ratio']}")
    print(f"A5 near-misses ({len(a5_near_misses)})      :")
    for nm in a5_near_misses:
        print(f"  - {nm['cell_id']}: run={nm['run_len']} ({nm['window_utc']} UTC), d1_peer_ratio={nm['d1_mean_peer_ratio']}")

    print(
        "ORACLE_JSON="
        + json.dumps(
            {
                "a1": a1_rows,
                "a2_2dp": a2_gb_2dp,
                "a2_exact": a2_gb_exact,
                "total_bytes": total_bytes,
                "a3_total": a3["total"],
                "a3_planned": a3["planned"],
                "a3": a3["unplanned"],
                "a4_2dp": a4_prb_2dp,
                "a4_exact": a4_prb_exact,
                "restarts": restarts,
                "a5": a5_ids,
                "a5_suspects": a5_suspects,
                "a5_near_misses": a5_near_misses,
            }
        )
    )


if __name__ == "__main__":
    main()
