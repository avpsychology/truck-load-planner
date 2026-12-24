// Tek araci dolduran kurucu: aday noktalar + ayni-SKU bloklari.
// Sinir/cakisma, destek, ezilme, LIFO, grup ve payload her yerlestirmede kesin denetlenir.
#pragma once
#include <atomic>
#include <chrono>
#include "model.hpp"

struct Rng {
  uint64_t s;
  explicit Rng(uint64_t seed = 1) : s(seed * 0x9E3779B97F4A7C15ull + 0x1234567) {}
  uint64_t next() {
    uint64_t z = (s += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
  }
  double u() { return (next() >> 11) * (1.0 / 9007199254740992.0); }
  int below(int n) { return int(next() % uint64_t(n)); }
  double range(double a, double b) { return a + (b - a) * u(); }
};

struct Clock {
  std::chrono::steady_clock::time_point t0, hard;
  std::atomic<bool> hit{false};
  bool over() {
    if (hit.load(std::memory_order_relaxed)) return true;
    if (std::chrono::steady_clock::now() < hard) return false;
    hit = true;
    return true;
  }
  double ms() const { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count(); }
};

struct Param {
  double zw = 0.05, yw = 0.01;  // nokta onceligi
  double ea = 2, eb = 0.3;      // verim / hacim usleri
  double front = 0;             // >0: yogun yuk one
  double capw = 0.3;            // zeminde dayanikli kutu tercihi
  int lcap = 1300 * U / 10;     // blok boyu tavani
  int side = 0;                 // 0 sol, 1 sag, 2 donusumlu
  int group = -1;
  std::vector<float> bias, quota;
};

class Builder {
 public:
  struct Blk { int x1, y1, z1, x2, y2, z2, t, stop, dx, dy, nx, ny, nz, first; bool frag; };
  struct Pt { int x, y, z; bool right; double key; };
  const Problem& p;
  Clock& clk;
  ll ops = 0;
  std::vector<Blk> blk;
  std::vector<int> rem;
  double weight = 0, volume = 0;

  Builder(const Problem& P, Clock& c) : p(P), clk(c), rem(P.t.size()) {
    ry_.resize(P.v.W / U + 2);
    rz_.resize(P.v.H / U + 2);
    ln_.resize(std::max({P.v.L, P.v.W, P.v.H}) / U + 1002);
    ln_[0] = std::log(0.5);
    for (size_t i = 1; i < ln_.size(); i++) ln_[i] = std::log(double(i));
    for (auto& t : P.t) {
      lvol_.push_back(std::log(std::max(t.vol, 1e-9)));
      ldens_.push_back(std::log(std::max(t.kg, 1e-3) / t.vol / 250.0));
      lcap_.push_back(std::log(std::min(1.0, (t.cap + 20) / 1500.0)));
    }
    tab_.assign(1 << 13, Slot());
  }

  Layout run(const Param& q, const std::vector<int>& avail, const Layout* keep, int keepX) {
    q_ = &q;
    rem = avail;
    blk.clear(); pts.clear(); dorm.clear(); stamp_++; used_ = 0; load.clear(); cap.clear(); ss.clear(); sc.clear(); sup.clear();
    weight = volume = 0;
    hasGroup = q.group;
    for (size_t i = 0; i < rem.size(); i++) {
      const Type& t = p.t[i];
      if (t.group >= 0 && t.group != q.group) rem[i] = 0;
      if (q.quota[i] < 1) rem[i] = int(std::ceil(rem[i] * double(q.quota[i])));
    }
    reach();
    lbias_.resize(rem.size());
    for (size_t i = 0; i < rem.size(); i++) lbias_[i] = std::log(double(q.bias[i]));
    addPt(0, 0, 0, false);
    addPt(0, p.v.W, 0, true);
    if (keep) {
      Layout k = *keep;
      std::sort(k.begin(), k.end(), [](const Box& a, const Box& b) { return a.z != b.z ? a.z < b.z : a.x != b.x ? a.x < b.x : a.y < b.y; });
      int mx = 1 << 30;
      for (auto& b : k) mx = std::min(mx, b.x);
      for (auto& b : k)
        if (b.x - mx + b.dx <= keepX && rem[b.t] > 0) tryPlace(b.x - mx, b.y, b.z, b.dx, b.dy, b.t, 1, 1, 1);
    }
    for (int s : p.stops) {
      types.clear();
      minKg = 1e18;
      for (size_t i = 0; i < rem.size(); i++)
        if (rem[i] > 0 && p.t[i].stop == s) types.push_back(int(i));
      if (types.empty()) continue;
      for (auto& a : dorm) { slot(a.x, a.y, a.z, a.right).state = 1; pts.push_back(a); }
      dorm.clear();
      while (step()) {
        if (clk.over()) break;
      }
      if (clk.over() && !blk.empty()) break;
    }
    return boxes();
  }

 private:
  struct Cand { double sc; int t, dx, dy, nx, ny, nz; };
  const Param* q_ = nullptr;
  struct Slot { int x, y, z; bool right; char state; unsigned stamp = 0; };  // 1 etkin, 2 uykuda, 3 kapali
  std::vector<Pt> pts, dorm;
  std::vector<Slot> tab_;
  unsigned stamp_ = 0;
  size_t used_ = 0;
  std::vector<double> ln_, lvol_, ldens_, lcap_, lbias_;
  std::vector<double> load, cap;
  std::vector<int> ss, sc;                    // her kutunun destek listesi (baslangic, adet)
  std::vector<std::pair<int, double>> sup;    // (alttaki kutu, yuk payi)
  std::vector<std::pair<int, double>> undo;
  std::vector<int> types, on, ry_, rz_;
  std::vector<Cand> cs;
  std::vector<std::pair<int, double>> con;
  int hasGroup = -1;
  double minKg = 0;

  void reach() {
    auto dp = [&](std::vector<int>& r, bool z) {
      std::fill(r.begin(), r.end(), 0);
      std::vector<int> ds;
      for (size_t i = 0; i < rem.size(); i++)
        if (rem[i] > 0) {
          const Type& t = p.t[i];
          if (z) ds.push_back((t.h + U - 1) / U);
          else { ds.push_back((t.w + U - 1) / U); if (t.rot) ds.push_back((t.l + U - 1) / U); }
        }
      std::sort(ds.begin(), ds.end());
      ds.erase(std::unique(ds.begin(), ds.end()), ds.end());
      for (int c = 1; c < int(r.size()); c++) {
        r[c] = r[c - 1];
        for (int d : ds) { if (d > c) break; r[c] = std::max(r[c], r[c - d] + d); }
      }
      ops += ll(r.size()) * ds.size();
    };
    dp(ry_, false);
    dp(rz_, true);
  }

  Layout boxes() const {
    Layout r;
    for (auto& b : blk) {
      int dz = p.t[b.t].h;
      for (int k = 0; k < b.nz; k++)
        for (int j = 0; j < b.ny; j++)
          for (int i = 0; i < b.nx; i++) r.push_back({b.x1 + i * b.dx, b.y1 + j * b.dy, b.z1 + k * dz, b.dx, b.dy, dz, b.t});
    }
    return r;
  }

  bool push(int box, double w) {
    ops += 5;
    load[box] += w;
    undo.push_back({box, w});
    if (load[box] > cap[box] + 1e-7) return false;
    for (int i = ss[box], e = i + sc[box]; i < e; i++)
      if (!push(sup[i].first, w * sup[i].second)) return false;
    return true;
  }

  bool tryPlace(int x, int y, int z, int dx, int dy, int ti, int nx, int ny, int nz) {
    const Type& t = p.t[ti];
    Blk c{x, y, z, x + nx * dx, y + ny * dy, z + nz * t.h, ti, t.stop, dx, dy, nx, ny, nz, int(load.size()), t.frag};
    if (x < 0 || y < 0 || z < 0 || c.x2 > p.v.L || c.y2 > p.v.W || c.z2 > p.v.H) return false;
    int n = nx * ny * nz;
    if (n > rem[ti] || weight + n * t.kg > p.v.payload + 1e-9) return false;
    ll contact = 0;
    on.clear();
    ops += blk.size() * 2 + 20;
    for (size_t i = 0; i < blk.size(); i++) {
      const Blk& b = blk[i];
      int oy = ov(c.y1, c.y2, b.y1, b.y2);
      if (oy <= 0) continue;
      int ox = ov(c.x1, c.x2, b.x1, b.x2), oz = ov(c.z1, c.z2, b.z1, b.z2);
      if (ox > 0) {
        if (oz > 0) return false;
        if (b.z1 >= c.z2) {
          if (b.z1 == c.z2 || b.stop > c.stop) return false;
        } else {
          if (c.stop > b.stop) return false;
          if (b.z2 == c.z1) {
            if (b.frag) return false;
            contact += ll(ox) * oy;
            on.push_back(int(i));
          }
        }
      } else if (oz > 0) {
        if (b.x1 >= c.x2 ? b.stop > c.stop : c.stop > b.stop) return false;
      }
    }
    if (z > 0 && double(contact) < 0.7501 * (c.x2 - c.x1) * double(c.y2 - c.y1)) return false;
    ops += n * 15;
    size_t supMark = sup.size(), boxMark = load.size();
    undo.clear();
    bool ok = true;
    double colKg = nz * t.kg;
    for (int k = 0; k < nz && ok; k++)
      for (int j = 0; j < ny && ok; j++)
        for (int i = 0; i < nx && ok; i++) {
          int id = int(load.size());
          load.push_back((nz - 1 - k) * t.kg);
          cap.push_back(t.cap);
          ss.push_back(int(sup.size()));
          sc.push_back(0);
          if (load[id] > cap[id] + 1e-7) { ok = false; break; }
          if (k > 0) { sup.push_back({id - nx * ny, 1.0}); sc[id] = 1; continue; }
          if (z == 0) continue;
          int bx = x + i * dx, by = y + j * dy, X1 = 1 << 30, X2 = 0, Y1 = 1 << 30, Y2 = 0;
          double tot = 0;
          con.clear();
          for (int s : on) {
            const Blk& b = blk[s];
            int ax1 = std::max(bx, b.x1), ax2 = std::min(bx + dx, b.x2), ay1 = std::max(by, b.y1), ay2 = std::min(by + dy, b.y2);
            if (ax1 >= ax2 || ay1 >= ay2) continue;
            int top = b.first + (b.nz - 1) * b.nx * b.ny;
            for (int jj = (ay1 - b.y1) / b.dy; jj <= (ay2 - 1 - b.y1) / b.dy; jj++)
              for (int ii = (ax1 - b.x1) / b.dx; ii <= (ax2 - 1 - b.x1) / b.dx; ii++) {
                double ar = double(ov(ax1, ax2, b.x1 + ii * b.dx, b.x1 + (ii + 1) * b.dx)) * ov(ay1, ay2, b.y1 + jj * b.dy, b.y1 + (jj + 1) * b.dy);
                con.push_back({top + jj * b.nx + ii, ar});
                tot += ar;
              }
            X1 = std::min(X1, ax1); X2 = std::max(X2, ax2); Y1 = std::min(Y1, ay1); Y2 = std::max(Y2, ay2);
          }
          ops += con.size() * 8 + 20;
          if (tot < 0.7501 * dx * double(dy) || 2 * bx + dx < 2 * X1 || 2 * bx + dx > 2 * X2 || 2 * by + dy < 2 * Y1 || 2 * by + dy > 2 * Y2) { ok = false; break; }
          for (auto& a : con) sup.push_back({a.first, a.second / tot});
          sc[id] = int(con.size());
          for (int s = ss[id], e = s + sc[id]; s < e && ok; s++) ok = push(sup[s].first, colKg * sup[s].second);
        }
    if (!ok) {
      for (auto& a : undo) load[a.first] -= a.second;
      sup.resize(supMark); load.resize(boxMark); cap.resize(boxMark); ss.resize(boxMark); sc.resize(boxMark);
      return false;
    }
    rem[ti] -= n;
    weight += n * t.kg;
    volume += n * t.vol;
    blk.push_back(c);
    addPoints(c);
    return true;
  }

  Slot& slot(int x, int y, int z, bool right) {
    if (used_ * 2 > tab_.size()) {
      std::vector<Slot> old(tab_.size() * 2);
      old.swap(tab_);
      for (auto& o : old) if (o.stamp == stamp_) find(o.x, o.y, o.z, o.right) = o;
    }
    Slot& s = find(x, y, z, right);
    if (s.stamp != stamp_) { s.x = x; s.y = y; s.z = z; s.right = right; s.state = 0; s.stamp = stamp_; used_++; }
    return s;
  }
  Slot& find(int x, int y, int z, bool right) {
    uint64_t h = (uint64_t(unsigned(x)) * 0x9E3779B97F4A7C15ull) ^ (uint64_t(unsigned(y)) * 0xC2B2AE3D27D4EB4Full) ^ (uint64_t(unsigned(z)) * 0x165667B19E3779F9ull) ^ (right ? 0x5bd1e995ull : 0);
    h ^= h >> 29;
    size_t m = tab_.size() - 1;
    for (size_t i = h & m;; i = (i + 1) & m) {
      Slot& s = tab_[i];
      if (s.stamp != stamp_ || (s.x == x && s.y == y && s.z == z && s.right == right)) return s;
    }
  }
  void addPt(int x, int y, int z, bool right) {
    if (x >= p.v.L || z >= p.v.H || (right ? y <= 0 : y >= p.v.W)) return;
    ops += 10;
    Slot& s = slot(x, y, z, right);
    if (s.state == 1 || s.state == 3) return;
    if (s.state == 2)
      for (size_t i = 0; i < dorm.size(); i++)
        if (dorm[i].x == x && dorm[i].y == y && dorm[i].z == z && dorm[i].right == right) { dorm[i] = dorm.back(); dorm.pop_back(); break; }
    s.state = 1;
    pts.push_back({x, y, z, right, x + q_->zw * z + q_->yw * (right ? p.v.W - y : y)});
  }
  // Noktadan yere/ust yuzeye dusus.
  int drop(int x, int y, int z, bool right) const {
    int r = 0, yy = right ? y - 1 : y;
    for (auto& b : blk)
      if (b.x1 <= x && x < b.x2 && b.y1 <= yy && yy < b.y2 && b.z2 <= z) r = std::max(r, b.z2);
    return r;
  }
  int slideX(int x, int y, int z, bool right) const {
    int r = 0, yy = right ? y - 1 : y;
    for (auto& b : blk)
      if (b.x2 <= x && b.y1 <= yy && yy < b.y2 && b.z1 <= z && z < b.z2) r = std::max(r, b.x2);
    return r;
  }
  int slideY(int x, int y, int z, bool right) const {
    int r = right ? p.v.W : 0;
    for (auto& b : blk) {
      if (b.x1 > x || x >= b.x2 || b.z1 > z || z >= b.z2) continue;
      if (!right && b.y2 <= y) r = std::max(r, b.y2);
      if (right && b.y1 >= y) r = std::min(r, b.y1);
    }
    return r;
  }
  void addPoints(const Blk& c) {
    ops += blk.size() * 16;
    for (int side = 0; side < 2; side++) {
      bool R = side;
      int ys = R ? c.y2 : c.y1;
      // arkasi
      int z = drop(c.x2, ys, c.z1, R);
      addPt(c.x2, ys, z, R);
      int y2 = slideY(c.x2, ys, z, R);
      if (y2 != ys) addPt(c.x2, y2, drop(c.x2, y2, z, R), R);
      // yani
      int yo = R ? c.y1 : c.y2;
      if (yo > 0 && yo < p.v.W) {
        z = drop(c.x1, yo, c.z1, R);
        addPt(c.x1, yo, z, R);
        int x2 = slideX(c.x1, yo, z, R);
        if (x2 != c.x1) addPt(x2, yo, drop(x2, yo, z, R), R);
      }
      // ustu
      if (!c.frag) {
        addPt(c.x1, ys, c.z2, R);
        int x2 = slideX(c.x1, ys, c.z2, R);
        if (x2 != c.x1) addPt(x2, ys, drop(x2, ys, c.z2, R), R);
      }
    }
    if (!c.frag)
      for (size_t i = 0; i + 1 < blk.size(); i++) {
        const Blk& b = blk[i];
        if (b.z2 == c.z2 && !b.frag && b.x2 >= c.x1 && b.x1 <= c.x2 && b.y2 >= c.y1 && b.y1 <= c.y2) {
          addPt(b.x1, b.y1, b.z2, false);
          addPt(b.x1, b.y2, b.z2, true);
        }
      }
  }

  double lg(int v) const { return ln_[(v + U / 2) / U]; }
  double lnN(int n) const { return n < int(ln_.size()) ? ln_[n] : std::log(double(n)); }

  bool step() {
    const Param& q = *q_;
    int bi = -1;
    double bk = 1e300;
    bool preferRight = q.side == 1 || (q.side == 2 && (blk.size() & 1));
    ops += pts.size() * 2 + 20;
    for (size_t i = 0; i < pts.size(); i++) {
      const Pt& a = pts[i];
      double k = a.key + (a.right != preferRight ? 1 : 0);
      if (k < bk) { bk = k; bi = int(i); }
    }
    if (bi < 0) return false;
    Pt a = pts[bi];
    auto retire = [&](char st) {
      slot(a.x, a.y, a.z, a.right).state = st;
      if (st == 2) dorm.push_back(a);
      pts[bi] = pts.back();
      pts.pop_back();
    };
    int yy = a.right ? a.y - 1 : a.y;
    int rx = p.v.L - a.x, ry = a.right ? a.y : p.v.W - a.y, rz = p.v.H - a.z;
    ops += blk.size() * 3 + types.size() * 5;
    for (auto& b : blk) {
      bool ix = b.x1 <= a.x && a.x < b.x2, iy = b.y1 <= yy && yy < b.y2, iz = b.z1 <= a.z && a.z < b.z2;
      if (ix && iy && iz) { retire(3); return true; }
      if (iy && iz && b.x1 > a.x) rx = std::min(rx, b.x1 - a.x);
      if (ix && iy && b.z1 > a.z) rz = std::min(rz, b.z1 - a.z);
      if (ix && iz) {
        if (!a.right && b.y1 > a.y) ry = std::min(ry, b.y1 - a.y);
        if (a.right && b.y2 < a.y) ry = std::min(ry, a.y - b.y2);
      }
    }
    cs.clear();
    double xr = 1 - 2.0 * a.x / p.v.L;
    double left = p.v.payload - weight;
    for (int ti : types) {
      const Type& t = p.t[ti];
      if (rem[ti] <= 0 || t.h > rz || t.kg > left + 1e-9) continue;
      int maxN = std::min<double>(rem[ti], (left + 1e-9) / std::max(t.kg, 1e-9));
      double base = lbias_[ti] + q.front * xr * ldens_[ti] + q.eb * lvol_[ti];
      if (a.z == 0) base += q.capw * lcap_[ti];
      for (int o = 0; o < (t.rot && t.l != t.w ? 2 : 1); o++) {
        int dx = o ? t.w : t.l, dy = o ? t.l : t.w;
        if (dx > rx || dy > ry) continue;
        int nzM = std::min({rz / t.h, t.nzCap, maxN});
        for (int nz = nzM; nz >= 1; nz = (nz > nzM - 2 && nz > 1) ? nz - 1 : (nz > 1 ? 1 : 0)) {
          int uz = nz * t.h, lz = rz - uz;
          bool closed = t.frag || (nz == t.nzCap);
          int hz = closed ? rz : uz + (lz - std::min(lz, rz_[lz / U] * U));
          double bz = base + q.ea * (lg(uz) - lg(hz)) + q.eb * lnN(nz);
          int nyM = std::min(ry / dy, maxN / nz);
          for (int ny = nyM; ny >= 1; ny--) {
            if (nyM - ny > 5 && ny > 1) continue;
            int uy = ny * dy, ly = ry - uy;
            int hy = uy + (ly - std::min(ly, ry_[ly / U] * U));
            double by = bz + q.ea * (lg(uy) - lg(hy)) + q.eb * lnN(ny);
            int nxM = std::min({rx / dx, maxN / nz / ny, std::max(1, q.lcap / dx)});
            for (int nx = 1; nx <= nxM; nx++) {
              if (nx > 4 && nx < nxM) continue;
              ops += 25;
              cs.push_back({by + q.eb * lnN(nx), ti, dx, dy, nx, ny, nz});
            }
          }
        }
      }
    }
    auto better = [](const Cand& a, const Cand& b) {
      if (a.sc != b.sc) return a.sc > b.sc;
      if (a.t != b.t) return a.t < b.t;
      if (a.dx != b.dx) return a.dx < b.dx;
      if (a.nx != b.nx) return a.nx < b.nx;
      if (a.ny != b.ny) return a.ny > b.ny;
      return a.nz > b.nz;
    };
    size_t head = std::min<size_t>(cs.size(), 6);
    std::partial_sort(cs.begin(), cs.begin() + head, cs.end(), better);
    for (size_t i = 0; i < cs.size() && i < 60; i++) {
      if (i == head) std::sort(cs.begin() + head, cs.end(), better);
      const Cand& c = cs[i];
      if (tryPlace(a.x, a.right ? a.y - c.ny * c.dy : a.y, a.z, c.dx, c.dy, c.t, c.nx, c.ny, c.nz)) return true;
    }
    retire(2);
    return true;
  }
};
