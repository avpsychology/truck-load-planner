// Problem modeli, aks fizigi ve bagimsiz son dogrulayici.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <string>
#include <vector>
typedef long long ll;
constexpr int U = 1000;  // 1 cm = 1000 birim (tamsayi geometri)

struct Type {
  std::string sku;
  int l, w, h, qty, stop, group;  // group: -1 = notr
  double kg, cap, vol;            // cap: ustte tasinabilir kumulatif kg; vol: m3
  bool rot, frag;
  int nzCap;                      // kendi ustune en cok kac kat
};
struct Vehicle {
  int L, W, H;
  double payload, tare, tareCg, kp, rb, fe, de, ratio, fmin, fmax, dmax, bmax, latMax;
  double vol, span, tareK, tareB;
  void init() {
    vol = double(L) / U * W / U * H / U / 1e6;
    span = rb - kp;
    tareB = tare * (tareCg - kp) / span;
    tareK = tare - tareB;
  }
  // Degismez 4: yanal sapma dara dahil; daranin Y merkezi W/2 kabul edilir. moment: yukun W/2'ye gore momenti.
  double lateral(double moment, double wt) const { return moment / (wt + tare); }
  // K: yukun kingpin'e dusen payi. Izinli aralik [Kmin,Kmax].
  void kRange(double wt, double& lo, double& hi) const {
    const double m = 0.5;  // kg emniyet
    lo = std::max((fmin + m * ratio - fe) / ratio - tareK, wt + tareB - bmax + m);
    hi = std::min((fmax - m * ratio - fe) / ratio - tareK, (dmax - m - de) / (1 - ratio) - tareK);
  }
};
struct Problem {
  std::string id;
  Vehicle v;
  std::vector<Type> t;
  std::vector<int> stops;  // azalan
  int ngroups = 0;
};
struct Box { int x, y, z, dx, dy, dz, t; };
typedef std::vector<Box> Layout;

struct Axle { double wt = 0, front = 0, drive = 0, bogie = 0, lat = 0, cgx = 0; };
inline Axle axle(const Problem& p, const Layout& a) {
  const Vehicle& v = p.v;
  Axle r;
  double mx = 0, my = 0;
  for (auto& b : a) {
    double w = p.t[b.t].kg;
    r.wt += w;
    mx += w * (b.x + b.dx * .5) / U;
    my += w * (b.y + b.dy * .5) / U;
  }
  double B = v.tareB + (mx - r.wt * v.kp) / v.span, K = v.tare + r.wt - B;
  r.front = v.fe + v.ratio * K;
  r.drive = v.de + (1 - v.ratio) * K;
  r.bogie = B;
  if (r.wt > 0) { r.cgx = mx / r.wt; r.lat = v.lateral(my - r.wt * v.W / U / 2, r.wt); }
  return r;
}
inline int ov(int a1, int a2, int b1, int b2) { return std::min(a2, b2) - std::max(a1, b1); }

// Iki eksenli izgara: yalniz ortak hucreye dusen kutu ciftlerini, her cifti bir kez uretir. Az kutuda tum ciftler.
// XY: ust uste binebilen kutular; YZ: ayni cikis koridorunu paylasan kutular.
enum Plane { XY, YZ };
constexpr int GRID_MIN = 400;
template <class F>
inline bool eachPair(const Vehicle& v, const Layout& a, Plane pl, F f) {
  const int n = int(a.size());
  if (n <= GRID_MIN) {
    for (int i = 0; i < n; i++)
      for (int j = 0; j < i; j++) if (!f(i, j)) return false;
    return true;
  }
  const int len = pl == XY ? v.L : v.H, cx = std::max(len / 256 + 1, (pl == XY ? 25 : 15) * U), cy = std::max(v.W / 256 + 1, 20 * U);
  const int nx = len / cx + 1, ny = v.W / cy + 1;
  auto p0 = [&](int i) { return pl == XY ? a[i].x : a[i].z; };
  auto pd = [&](int i) { return pl == XY ? a[i].dx : a[i].dz; };
  std::vector<std::vector<int>> c(size_t(nx) * ny);
  auto lo = [](int s, int k) { return s / k; };
  auto hi = [](int s, int d, int k) { return (s + d - 1) / k; };
  for (int i = 0; i < n; i++)
    for (int gx = lo(p0(i), cx); gx <= hi(p0(i), pd(i), cx); gx++)
      for (int gy = lo(a[i].y, cy); gy <= hi(a[i].y, a[i].dy, cy); gy++) c[size_t(gx) * ny + gy].push_back(i);
  for (int gx = 0; gx < nx; gx++)
    for (int gy = 0; gy < ny; gy++) {
      auto& q = c[size_t(gx) * ny + gy];
      for (size_t s = 0; s < q.size(); s++)
        for (size_t t = 0; t < s; t++) {
          const int i = q[s], j = q[t];
          if (std::max(lo(p0(i), cx), lo(p0(j), cx)) != gx || std::max(lo(a[i].y, cy), lo(a[j].y, cy)) != gy) continue;
          if (!f(i, j)) return false;
        }
    }
  return true;
}

inline bool lifoOk(const Problem& p, const Layout& a) {
  if (p.stops.size() < 2) return true;
  auto ok = [&](int i, int j) {
    int si = p.t[a[i].t].stop, sj = p.t[a[j].t].stop;
    if (si == sj) return true;
    const Box &e = si < sj ? a[i] : a[j], &q = si < sj ? a[j] : a[i];  // e daha erken iner
    if (ov(e.y, e.y + e.dy, q.y, q.y + q.dy) <= 0) return true;
    if (q.x >= e.x + e.dx && ov(e.z, e.z + e.dz, q.z, q.z + q.dz) > 0) return false;
    return !(q.z >= e.z + e.dz && ov(e.x, e.x + e.dx, q.x, q.x + q.dx) > 0);
  };
  return eachPair(p.v, a, YZ, ok) && (int(a.size()) <= GRID_MIN || eachPair(p.v, a, XY, ok));
}
// Kurucudan bagimsiz tam dogrulama; bos metin = gecerli.
inline std::string validate(const Problem& p, const Layout& a) {
  const Vehicle& v = p.v;
  const int n = int(a.size());
  int g = -1;
  for (auto& b : a) {
    const Type& t = p.t[b.t];
    if (b.x < 0 || b.y < 0 || b.z < 0 || b.x + b.dx > v.L || b.y + b.dy > v.W || b.z + b.dz > v.H) return "sinir";
    bool same = b.dx == t.l && b.dy == t.w, turn = b.dx == t.w && b.dy == t.l;
    if (b.dz != t.h || !(same || (t.rot && turn))) return "yonelim";
    if (t.group >= 0) { if (g >= 0 && g != t.group) return "grup"; g = t.group; }
  }
  struct Contact { int low, next; double area; };
  std::vector<Contact> con;
  std::vector<int> head(n, -1);
  auto add = [&](int up, int low, double ar) { con.push_back({low, head[up], ar}); head[up] = int(con.size()) - 1; };
  if (!eachPair(v, a, XY, [&](int i, int j) {
        const Box &b = a[i], &c = a[j];
        int ox = ov(b.x, b.x + b.dx, c.x, c.x + c.dx);
        if (ox <= 0) return true;
        int oy = ov(b.y, b.y + b.dy, c.y, c.y + c.dy);
        if (oy <= 0) return true;
        if (ov(b.z, b.z + b.dz, c.z, c.z + c.dz) > 0) return false;
        if (c.z + c.dz == b.z) add(i, j, double(ox) * oy);
        else if (b.z + b.dz == c.z) add(j, i, double(ox) * oy);
        return true;
      })) return "cakisma";
  std::vector<double> load(n, 0);
  std::vector<int> ord(n);
  for (int i = 0; i < n; i++) ord[i] = i;
  std::sort(ord.begin(), ord.end(), [&](int i, int j) { return a[i].z != a[j].z ? a[i].z > a[j].z : i < j; });
  for (int i : ord) {
    const Box& b = a[i];
    if (load[i] > p.t[b.t].cap + 1e-6) return "ezilme";
    if (b.z == 0) continue;
    double tot = 0;
    int x1 = 1 << 30, x2 = 0, y1 = 1 << 30, y2 = 0;
    for (int k = head[i]; k >= 0; k = con[k].next) {
      const Box& c = a[con[k].low];
      if (p.t[c.t].frag) return "kirilgan";
      tot += con[k].area;
      x1 = std::min(x1, std::max(b.x, c.x)); x2 = std::max(x2, std::min(b.x + b.dx, c.x + c.dx));
      y1 = std::min(y1, std::max(b.y, c.y)); y2 = std::max(y2, std::min(b.y + b.dy, c.y + c.dy));
    }
    if (tot < 0.75 * b.dx * b.dy) return "destek";
    if (2 * b.x + b.dx < 2 * x1 || 2 * b.x + b.dx > 2 * x2 || 2 * b.y + b.dy < 2 * y1 || 2 * b.y + b.dy > 2 * y2) return "agirlik merkezi";
    for (int k = head[i]; k >= 0; k = con[k].next) load[con[k].low] += (load[i] + p.t[b.t].kg) * con[k].area / tot;
  }
  Axle x = axle(p, a);
  if (x.wt > v.payload + 1e-6) return "payload";
  if (n && (x.front < v.fmin || x.front > v.fmax || x.drive > v.dmax || x.bogie > v.bmax || std::fabs(x.lat) > v.latMax)) return "aks";
  if (!lifoOk(p, a)) return "lifo";
  return "";
}
