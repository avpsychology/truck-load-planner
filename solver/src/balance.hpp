// Aks/yanal denge: yukleme, x'te bagimsiz dilimlere ayrilir; dilimler siralanir,
// aynalanir ve kaydirilir. Hala sinir disiysa ustu bos kutular geri verilir.
#pragma once
#include "builder.hpp"

// Dusuk = iyi. >=100: sert sinir ihlali.
inline double balanceScore(const Problem& p, double wt, double cgx, double lat) {
  if (wt <= 0) return 0;
  const Vehicle& v = p.v;
  double lo, hi;
  v.kRange(wt, lo, hi);
  double K = wt * (v.rb - cgx) / v.span;
  double viol = std::max(0.0, std::max(lo - K, K - hi)) / 1000 + std::max(0.0, std::fabs(lat) - (v.latMax - 0.01));
  if (viol > 0) return 100 + viol;
  double k = v.tareK + K;
  double front = v.fe + v.ratio * k, drive = v.de + (1 - v.ratio) * k, bogie = v.tareB + wt - K;
  double mid = (v.fmin + v.fmax) / 2, half = (v.fmax - v.fmin) / 2;
  double use = std::max({drive / v.dmax, bogie / v.bmax, std::fabs(front - mid) / half});
  return use + 2 * std::fabs(lat) / v.latMax;
}

struct Balancer {
  const Problem& p;
  ll ops = 0;
  explicit Balancer(const Problem& P) : p(P) {}
  struct Slab { int x1, x2, y1, y2, smin, smax; double w, mx, my; std::vector<int> id; bool fx = false, fy = false; int sy = 0; };

  double shiftScore(double wt, double cg0, int len, int& best) const {
    int S = (p.v.L - len) / U;
    auto f = [&](int s) { return balanceScore(p, wt, cg0 + s, 0); };
    int a = 0, b = S;  // disbukey: uclu arama
    while (b - a > 2) {
      int m1 = a + (b - a) / 3, m2 = b - (b - a) / 3;
      if (f(m1) <= f(m2)) b = m2; else a = m1;
    }
    double r = 1e300;
    for (int s = a; s <= b; s++) if (f(s) < r - 1e-12) { r = f(s); best = s; }
    return r;
  }

  double arrange(Layout& a) {
    if (a.empty()) return 0;
    const double W2 = double(p.v.W) / U / 2;
    std::vector<int> o(a.size());
    for (size_t i = 0; i < o.size(); i++) o[i] = int(i);
    std::sort(o.begin(), o.end(), [&](int i, int j) { return a[i].x != a[j].x ? a[i].x < a[j].x : i < j; });
    std::vector<Slab> s;
    for (int i : o) {
      const Box& b = a[i];
      int st = p.t[b.t].stop;
      if (s.empty() || b.x >= s.back().x2) s.push_back({b.x, b.x + b.dx, b.y, b.y + b.dy, st, st, 0, 0, 0, {}});
      Slab& q = s.back();
      q.x2 = std::max(q.x2, b.x + b.dx);
      q.y1 = std::min(q.y1, b.y); q.y2 = std::max(q.y2, b.y + b.dy);
      q.smin = std::min(q.smin, st); q.smax = std::max(q.smax, st);
      q.id.push_back(i);
    }
    // Durak sirasi monoton olmayan komsulari birlestir.
    for (bool ch = true; ch;) {
      ch = false;
      for (size_t i = 0; i < s.size() && !ch; i++)
        for (size_t j = s.size() - 1; j > i; j--)
          if (s[i].smin < s[j].smax) {
            for (size_t k = i + 1; k <= j; k++) {
              s[i].x2 = std::max(s[i].x2, s[k].x2);
              s[i].y1 = std::min(s[i].y1, s[k].y1); s[i].y2 = std::max(s[i].y2, s[k].y2);
              s[i].smin = std::min(s[i].smin, s[k].smin); s[i].smax = std::max(s[i].smax, s[k].smax);
              s[i].id.insert(s[i].id.end(), s[k].id.begin(), s[k].id.end());
            }
            s.erase(s.begin() + i + 1, s.begin() + j + 1);
            ch = true;
            break;
          }
    }
    double wt = 0;
    int len = 0;
    for (auto& q : s) {
      q.w = q.mx = q.my = 0;
      for (int i : q.id) {
        const Box& b = a[i];
        double w = p.t[b.t].kg;
        q.w += w;
        q.mx += w * (b.x - q.x1 + b.dx * .5) / U;
        q.my += w * ((b.y + b.dy * .5) / U - W2);
      }
      wt += q.w;
      len += q.x2 - q.x1;
    }
    auto cg = [&]() {
      double m = 0, x = 0;
      for (auto& q : s) {
        double l = double(q.x2 - q.x1) / U;
        m += q.w * x + (q.fx ? q.w * l - q.mx : q.mx);
        x += l;
      }
      return m / wt;
    };
    int sh = 0;
    double best = shiftScore(wt, cg(), len, sh);
    auto tryIt = [&]() {
      ops += s.size() * 3 + 300;
      int t = 0;
      double c = shiftScore(wt, cg(), len, t);
      if (c < best - 1e-9) { best = c; sh = t; return true; }
      return false;
    };
    for (int pass = 0; pass < 4; pass++) {
      bool imp = false;
      for (size_t i = 0; i < s.size(); i++) {
        if (s[i].smin == s[i].smax) {
          s[i].fx = !s[i].fx;
          if (tryIt()) imp = true; else s[i].fx = !s[i].fx;
        }
        for (size_t j = i + 1; j < s.size(); j++) {
          if (s[i].smin != s[j].smax || s[i].smax != s[j].smin) {
            // i ile j'nin takasi arada kalan herkesle monoton kalmali
            if (s[j].smin < s[i].smax) continue;
          }
          std::swap(s[i], s[j]);
          bool mono = true;
          for (size_t k = i; k <= j && mono; k++) {
            if (k != i && s[i].smin < s[k].smax) mono = false;
            if (k != j && s[k].smin < s[j].smax) mono = false;
          }
          if (mono && tryIt()) imp = true; else std::swap(s[i], s[j]);
        }
      }
      if (!imp) break;
    }
    // Yanal: buyuk momentten baslayarak ayna isareti, sonra dilim kaydirma.
    std::vector<int> q(s.size());
    for (size_t i = 0; i < q.size(); i++) q[i] = int(i);
    std::sort(q.begin(), q.end(), [&](int i, int j) { double x = std::fabs(s[i].my), y = std::fabs(s[j].my); return x != y ? x > y : i < j; });
    double sum = 0;
    for (int i : q) {
      if (s[i].my * sum > 0) s[i].fy = true;
      sum += s[i].fy ? -s[i].my : s[i].my;
    }
    for (int i : q) {
      if (std::fabs(sum) < 1e-9) break;
      int y1 = s[i].fy ? p.v.W - s[i].y2 : s[i].y1, y2 = y1 + s[i].y2 - s[i].y1;
      double want = -sum / s[i].w;
      int c = int(want);  // sifira dogru tam cm
      c = std::max(-(y1 / U), std::min((p.v.W - y2) / U, c));
      s[i].sy = c * U;
      sum += c * s[i].w;
    }
    int x = sh * U;
    for (auto& g : s) {
      for (int i : g.id) {
        Box& b = a[i];
        int rx = b.x - g.x1, l = g.x2 - g.x1;
        b.x = x + (g.fx ? l - rx - b.dx : rx);
        if (g.fy) b.y = p.v.W - b.y - b.dy;
        b.y += g.sy;
      }
      x += g.x2 - g.x1;
    }
    ops += a.size() * 120 + 1000;
    Axle ax = axle(p, a);
    return balanceScore(p, ax.wt, ax.cgx, ax.lat);
  }

  // Ustu bos zemin kutularini yan bosluklarda tam cm kaydirarak kalan yanal sapmayi eritir.
  double slide(Layout& a, double sc) {
    if (sc >= 100) return sc;
    double sum = 0, wt = 0;
    auto mom = [&](const Box& b) { return p.t[b.t].kg * ((b.y + b.dy * .5) - p.v.W * .5) / U; };
    for (auto& b : a) { sum += mom(b); wt += p.t[b.t].kg; }
    ops += a.size() * 5;
    std::vector<int> o;
    for (size_t i = 0; i < a.size(); i++) if (a[i].z == 0) o.push_back(int(i));
    std::sort(o.begin(), o.end(), [&](int i, int j) { double x = p.t[a[i].t].kg, y = p.t[a[j].t].kg; return x != y ? x > y : i < j; });
    for (int i : o) {
      if (std::fabs(sum) < 0.002 * wt) break;
      Box& b = a[i];
      double w = p.t[b.t].kg;
      if (std::fabs(sum) < w) continue;  // 1 cm bile fazla
      int lo = 0, hi = p.v.W - b.dy;
      bool ok = true;
      for (size_t j = 0; j < a.size() && ok; j++) {
        const Box& c = a[j];
        if (int(j) == i || ov(b.x, b.x + b.dx, c.x, c.x + c.dx) <= 0) continue;
        if (c.z == b.dz && ov(b.y, b.y + b.dy, c.y, c.y + c.dy) > 0) ok = false;
        // b'nin tepesine degecek kutular da engel sayilir (destek degismesin)
        if (c.z > b.dz) continue;
        if (c.y + c.dy <= b.y) lo = std::max(lo, c.y + c.dy);
        else if (c.y >= b.y + b.dy) hi = std::min(hi, c.y - b.dy);
      }
      ops += a.size() * 3;
      if (!ok) continue;
      int d = std::max(-((b.y - lo) / U), std::min((hi - b.y) / U, int(-sum / w)));
      if (!d) continue;
      int y0 = b.y;
      b.y += d * U;
      for (size_t j = 0; j < a.size() && ok && p.stops.size() > 1; j++) {
        const Box& c = a[j];
        int sb = p.t[b.t].stop, sj = p.t[c.t].stop;
        if (sb == sj || ov(b.y, b.y + b.dy, c.y, c.y + c.dy) <= 0) continue;
        if (ov(b.z, b.z + b.dz, c.z, c.z + c.dz) > 0 && ((c.x >= b.x + b.dx && sj > sb) || (b.x >= c.x + c.dx && sb > sj))) ok = false;
        if (c.z >= b.z + b.dz && sj > sb && ov(b.x, b.x + b.dx, c.x, c.x + c.dx) > 0) ok = false;
      }
      if (!ok) { b.y = y0; continue; }
      sum += d * w;
    }
    Axle ax = axle(p, a);
    return balanceScore(p, ax.wt, ax.cgx, ax.lat);
  }

  // Ince ayar: tek kutu kaydirma / takas / tasima. Once ucuz denge farki ve cakisma,
  // sonra tam dogrulama; yalniz iyilestiren hamle kabul edilir.
  double polish(Layout& a, double sc, Rng& r, ll budget) {
    int n = int(a.size());
    if (n < 2 || sc >= 100) return sc;
    ll end = ops + budget;
    double wt = 0, mx = 0, my = 0;
    auto X = [&](const Box& b) { return p.t[b.t].kg * (b.x + b.dx * .5) / U; };
    auto Y = [&](const Box& b) { return p.t[b.t].kg * ((b.y + b.dy * .5) - p.v.W * .5) / U; };
    for (auto& b : a) { wt += p.t[b.t].kg; mx += X(b); my += Y(b); }
    auto free = [&](int i) {
      const Box& b = a[i];
      if (b.x < 0 || b.y < 0 || b.z < 0 || b.x + b.dx > p.v.L || b.y + b.dy > p.v.W || b.z + b.dz > p.v.H) return false;
      for (int j = 0; j < n; j++)
        if (j != i && ov(b.x, b.x + b.dx, a[j].x, a[j].x + a[j].dx) > 0 && ov(b.y, b.y + b.dy, a[j].y, a[j].y + a[j].dy) > 0 && ov(b.z, b.z + b.dz, a[j].z, a[j].z + a[j].dz) > 0) return false;
      return true;
    };
    while (ops < end) {
      ops += 60;
      int i = r.below(n), j = r.below(n);
      if (i == j) continue;
      Box bi = a[i], bj = a[j];
      double m = r.u(), w = p.t[bi.t].kg;
      bool swap = false;
      Box q = bi;
      if (m < .3) {
        if (bi.t == bj.t || bi.dz != bj.dz || w == p.t[bj.t].kg) continue;
        bool same = bi.dx == bj.dx && bi.dy == bj.dy, turn = bi.dx == bj.dy && bi.dy == bj.dx && p.t[bi.t].rot && p.t[bj.t].rot;
        if (!same && !turn) continue;
        swap = true;
        std::swap(a[i].t, a[j].t);
      } else if (m < .55) {
        int d = r.u() < .5 && w > 0 ? int(std::max(-250.0, std::min(250.0, -my / w))) : r.below(61) - 30;
        if (!d) continue;
        q.y += d * U;
        a[i] = q;
      } else {
        if (p.t[q.t].rot && r.u() < .5) std::swap(q.dx, q.dy);
        q.x = r.u() < .5 ? bj.x : bj.x + bj.dx - q.dx;
        q.y = r.u() < .5 ? bj.y : bj.y + bj.dy - q.dy;
        q.z = bj.z;
        switch (r.below(4)) {
          case 0: q.y = bj.y + bj.dy; break;
          case 1: q.y = bj.y - q.dy; break;
          case 2: q.x = bj.x + bj.dx; break;
          default: q.z = bj.z + bj.dz;
        }
        a[i] = q;
      }
      double nx = mx - X(bi) + X(a[i]), ny = my - Y(bi) + Y(a[i]);
      if (swap) { nx += X(a[j]) - X(bj); ny += Y(a[j]) - Y(bj); }
      double s = balanceScore(p, wt, nx / wt, p.v.lateral(ny, wt));
      bool ok = s < sc - 1e-6;
      if (ok && !swap) { ops += 2 * n; ok = free(i); }
      if (ok) { ops += 8ll * n * n; ok = validate(p, a).empty(); }
      if (ok) { sc = s; mx = nx; my = ny; }
      else { a[i] = bi; if (swap) a[j] = bj; }
    }
    return sc;
  }

  // Gecerli hale getirir; gerekirse kutu cikarir.
  double finalize(Layout& a) {
    double sc = arrange(a);
    while (sc >= 100 && !a.empty()) {
      double lat = 0, wt = 0, mx = 0;
      for (auto& b : a) {
        double w = p.t[b.t].kg;
        wt += w; mx += w * (b.x + b.dx * .5) / U; lat += w * ((b.y + b.dy * .5) - p.v.W * .5) / U;
      }
      std::vector<std::pair<double, int>> cand;
      for (size_t i = 0; i < a.size(); i++) {
        const Box& b = a[i];
        bool top = true;
        for (auto& c : a)
          if (c.z == b.z + b.dz && ov(b.x, b.x + b.dx, c.x, c.x + c.dx) > 0 && ov(b.y, b.y + b.dy, c.y, c.y + c.dy) > 0) { top = false; break; }
        if (!top) continue;
        double w = p.t[b.t].kg, W = wt - w;
        double s = W <= 1e-9 ? 99 : balanceScore(p, W, (mx - w * (b.x + b.dx * .5) / U) / W, p.v.lateral(lat - w * ((b.y + b.dy * .5) - p.v.W * .5) / U, W));
        s = (s - sc) / (p.t[b.t].vol + w / 300);  // birim yuk basina iyilesme
        cand.push_back({s, int(i)});
      }
      ops += 2 * ll(a.size()) * a.size();
      // Cok kutulu yuklerde toplu cikar (hepsinin ustu bos, birbirinden bagimsiz).
      size_t k = std::min(cand.size(), std::max<size_t>(1, a.size() / 60));
      std::partial_sort(cand.begin(), cand.begin() + k, cand.end());
      std::vector<int> del;
      for (size_t i = 0; i < k; i++) del.push_back(cand[i].second);
      std::sort(del.rbegin(), del.rend());
      for (int i : del) a.erase(a.begin() + i);
      sc = arrange(a);
    }
    return sc;
  }
};
