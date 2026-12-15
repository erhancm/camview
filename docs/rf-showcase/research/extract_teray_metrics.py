#!/usr/bin/env python3
"""Reproduce the Teray measured-filter metrics in measured-summary.json.

Pure standard library (no numpy/skrf). Reads touchstone/LPF1.s2p (5 GHz LPF = f-teray-5g),
LPF2.s2p (8 GHz LPF = f-teray-8g, the 5th primary filter) and 10GBPF.s2p (10 GHz BPF =
extra capability example f-teray-10g) from this folder and prints the extracted numbers
as JSON.

Conventions:
  * S11/S21/S12/S22 are parsed from dB/angle pairs (the files are '# Hz S dB R 50').
  * 10GBPF: f0 = frequency of peak S21 in 8-12 GHz; -1/-3 dB BW are relative to the
    measured peak; -10 dB S21 BW is absolute; S11 bands are absolute crossings.
  * LPF1/LPF2: -3/-20/-30/-40 dB crossings are relative to the S21 value at 1 GHz;
    passband RL is the worst S11 over 0.1-4.5 GHz. (LPF2 reports that same window for
    direct comparison with LPF1; its full passband RL over 0.1-7.5 GHz is in
    measured-summary.json.)
"""
import cmath
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))


def parse_s2p(path):
    freqs, s11, s21, s22 = [], [], [], []
    for line in open(path, encoding="utf-8", errors="replace"):
        t = line.strip()
        if not t or t.startswith("!") or t.startswith("#"):
            continue
        p = t.split()
        if len(p) < 9:
            continue
        freqs.append(float(p[0]) / 1e9)
        s11.append(float(p[1]))
        s21.append(float(p[3]))
        s22.append(float(p[7]))
    return freqs, s11, s21, s22


def at(f, arr, freq):
    i = min(range(len(f)), key=lambda k: abs(f[k] - freq))
    return f[i], arr[i]


def crossings(f, y, level):
    out = []
    for i in range(len(f) - 1):
        if (y[i] - level) * (y[i + 1] - level) <= 0 and y[i] != y[i + 1]:
            out.append(f[i] + (level - y[i]) * (f[i + 1] - f[i]) / (y[i + 1] - y[i]))
    return out


def analyze_bpf(f, s11, s21, s22):
    ip = max(range(len(f)), key=lambda i: s21[i] if 8 <= f[i] <= 12 else -999)
    f0, peak = f[ip], s21[ip]
    d = {
        "f0_ghz": round(f0, 4),
        "peak_s21_db": round(peak, 2),
        "insertion_loss_db": round(-peak, 2),
        "s11_at_f0_db": round(s11[ip], 2),
        "s22_at_f0_db": round(s22[ip], 2),
    }
    for b in (1, 3, 10):
        cs = crossings(f, s21, peak - b)
        lo, hi = max(x for x in cs if x < f0), min(x for x in cs if x > f0)
        d[f"minus{b}db_bw"] = {
            "edges_ghz": [round(lo, 4), round(hi, 4)],
            "bw_mhz": round((hi - lo) * 1000, 1),
            "center_ghz": round((lo + hi) / 2, 4),
        }
    for lvl in (-10, -15):
        cs = crossings(f, s11, lvl)
        d[f"s11_below_{lvl}db_ghz"] = [
            round(max(x for x in cs if x < f0), 4),
            round(min(x for x in cs if x > f0), 4),
        ]
    lo, hi = d["minus3db_bw"]["edges_ghz"]
    inb = [s11[i] for i in range(len(f)) if lo <= f[i] <= hi]
    d["rl_in_minus3db_band"] = {
        "max_db": round(max(inb), 2),
        "median_db": round(sorted(inb)[len(inb) // 2], 2),
    }
    d["out_of_band_s21_db"] = {
        str(fq): round(at(f, s21, fq)[1], 2) for fq in (8, 9, 9.5, 10, 10.5, 11, 12, 13)
    }
    return d


def analyze_lpf(f, s11, s21, rl_hi=4.5):
    ref = s21[min(range(len(f)), key=lambda i: abs(f[i] - 1.0))]
    d = {"s21_at_1ghz_db": round(ref, 2)}
    d["il_at_ghz"] = {
        str(fq): round(at(f, s21, fq)[1], 2)
        for fq in (0.1, 0.5, 1, 2, 3, 4, 4.5, 4.8, 5, 5.5, 6, 7, 7.5, 8)
    }
    for b in (3, 20, 30, 40):
        cs = [x for x in crossings(f, s21, ref - b) if x > 1.0]
        d[f"minus{b}db_cutoff_ghz"] = round(min(cs), 3) if cs else None
    pb = [i for i in range(len(f)) if 0.1 <= f[i] <= rl_hi]
    worst = max(pb, key=lambda i: s11[i])
    d[f"passband_rl_0p1_{str(rl_hi).replace('.', 'p')}ghz"] = {
        "worst_db": round(s11[worst], 2),
        "worst_freq_ghz": round(f[worst], 3),
        "median_db": round(sorted(s11[i] for i in pb)[len(pb) // 2], 2),
    }
    if rl_hi > 6.0:
        # 8 GHz LPF: 9-15 GHz stopband and the 15-18 GHz re-entry hump.
        seg = [(s21[i], f[i]) for i in range(len(f)) if 9 <= f[i] <= 15]
        d["stopband_9_15ghz"] = {
            "max_db": round(max(seg)[0], 2),
            "max_freq_ghz": round(max(seg)[1], 3),
            "min_db": round(min(seg)[0], 1),
            "min_freq_ghz": round(min(seg)[1], 3),
        }
        seg2 = [(s21[i], f[i]) for i in range(len(f)) if 15 <= f[i] <= 18]
        d["reentry_15_18ghz"] = {
            "max_db": round(max(seg2)[0], 2),
            "max_freq_ghz": round(max(seg2)[1], 3),
        }
        d["s21_at_ghz"] = {
            str(fq): round(at(f, s21, fq)[1], 2) for fq in (8.5, 16, 18)
        }
    else:
        seg = [s21[i] for i in range(len(f)) if 5.5 <= f[i] <= 8]
        d["stopband_5p5_8ghz_max_db"] = round(max(seg), 1)
        sp = max(range(len(f)), key=lambda i: s21[i] if 11 <= f[i] <= 14 else -999)
        d["spurious_peak"] = {"ghz": round(f[sp], 2), "s21_db": round(s21[sp], 1)}
    return d


def main():
    out = {}
    for name in ("LPF1", "LPF2", "10GBPF"):
        f, s11, s21, s22 = parse_s2p(os.path.join(HERE, "touchstone", name + ".s2p"))
        if name == "10GBPF":
            out[name] = analyze_bpf(f, s11, s21, s22)
        else:
            out[name] = analyze_lpf(f, s11, s21, rl_hi=7.5 if name == "LPF2" else 4.5)
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
