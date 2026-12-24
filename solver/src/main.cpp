// MM 3D yukleme cozucusu. Mimari icin bkz. README.md
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <memory>
#include <set>
#include <sstream>
#include <thread>
#include "balance.hpp"
#include "json.hpp"

static constexpr int WORKERS = 4;             // mantiksal isci; donanimdan bagimsiz (determinizm)
static constexpr double OPS_PER_MS = 220000;  // isci basina is birimi / ms: bos makinede sinirin ~dortte biri-ucte biri

struct Truck { Layout a; Param q; double kg = 0, vol = 0, cost = 0, bal = 0; };
struct Sol { std::vector<Truck> tr; std::vector<int> pool; double pc = 0; };

struct Ctx {
  Problem p;
  Clock clk;
  std::vector<double> ic;  // urun maliyeti
  double lb = 1;
  bool verbose = false;
  int seed = 0;
};

static int toU(double cm) { return int(std::llround(cm * U)); }

static Problem load(const JV& j) {
  Problem p;
  p.id = j.str("scenario_id");
  const JV& v = j.req("vehicle", "manifest");
  if (v.k != JV::OBJ) throw std::runtime_error("girdi hatasi: vehicle bir nesne olmali");
  const std::string V = "vehicle", VL = "vehicle.limits_kg";
  auto olcu = [](double cm, const std::string& ad) {
    if (cm <= 0 || cm > 1e5) throw std::runtime_error("girdi hatasi: " + ad + " 0 ile 100000 cm arasinda olmali");
    return toU(cm);
  };
  Vehicle& w = p.v;
  w.L = olcu(v.numOr("length_cm", V, 1360), "vehicle.length_cm");
  w.W = olcu(v.numOr("width_cm", V, 245), "vehicle.width_cm");
  w.H = olcu(v.numOr("height_cm", V, 270), "vehicle.height_cm");
  w.payload = v.numOr("payload_max_kg", V, 24000); w.tare = v.numOr("tare_kg", V, 7200); w.tareCg = v.numOr("tare_cg_x_cm", V, 680);
  w.kp = v.numOr("kingpin_x_cm", V, 160); w.rb = v.numOr("rear_bogie_x_cm", V, 1030);
  w.fe = v.numOr("tractor_front_empty_kg", V, 4800); w.de = v.numOr("tractor_drive_empty_kg", V, 3000);
  w.ratio = v.numOr("kingpin_to_front_ratio", V, 0.22);
  JV empty;
  empty.k = JV::OBJ;
  const JV& l = v.get("limits_kg") ? *v.get("limits_kg") : empty;
  if (l.k != JV::OBJ) throw std::runtime_error("girdi hatasi: vehicle.limits_kg bir nesne olmali");
  w.fmin = l.numOr("front_min", VL, 5200); w.fmax = l.numOr("front_max", VL, 7500); w.dmax = l.numOr("drive_max", VL, 11500); w.bmax = l.numOr("bogie_max", VL, 24000);
  w.latMax = v.numOr("max_lateral_cg_offset_cm", V, 12);
  if (w.payload <= 0 || w.tare < 0 || w.rb <= w.kp) throw std::runtime_error("girdi hatasi: vehicle kapasite, dara veya dingil konumlari gecersiz");
  w.init();
  std::map<std::string, int> gm;
  const JV& items = j.req("items", "manifest");
  if (items.k != JV::ARR) throw std::runtime_error("girdi hatasi: manifest.items bir liste olmali");
  for (size_t i = 0; i < items.a.size(); i++) {
    const JV& e = items.a[i];
    const std::string I = "items[" + std::to_string(i) + "]";
    Type t;
    t.sku = e.text("sku", I);
    t.l = olcu(e.num("length_cm", I), I + ".length_cm"); t.w = olcu(e.num("width_cm", I), I + ".width_cm"); t.h = olcu(e.num("height_cm", I), I + ".height_cm");
    t.qty = e.integer("quantity", I, 0); t.stop = e.integer("stop", I, -1e9); t.kg = e.num("weight_kg", I, 0);
    t.rot = e.boolean("rotatable_xy", I); t.frag = e.boolean("fragile", I);
    const JV* cap = e.get("max_stack_load_kg");
    const bool bos = !cap || cap->k == JV::NUL;
    t.cap = t.frag && bos ? 0 : e.num("max_stack_load_kg", I, 0);  // kirilmaz urunde sinir zorunlu
    if (t.frag) t.cap = 0;
    t.vol = double(t.l) / U * t.w / U * t.h / U / 1e6;
    t.group = -1;
    const JV* g = e.get("incompatible_group");
    if (g && g->k != JV::NUL) t.group = gm.emplace(e.text("incompatible_group", I), int(gm.size())).first->second;
    t.nzCap = t.frag ? 1 : 1 + int(std::min(1000.0, (t.cap + 1e-7) / std::max(t.kg, 1e-6)));
    if (t.qty > 0) p.t.push_back(t);
  }
  p.ngroups = int(gm.size());
  for (auto& t : p.t) p.stops.push_back(t.stop);
  std::sort(p.stops.rbegin(), p.stops.rend());
  p.stops.erase(std::unique(p.stops.begin(), p.stops.end()), p.stops.end());
  return p;
}

static double lowerBound(const Problem& p) {
  double V = 0, K = 0, tall = 0;
  std::vector<double> gv(p.ngroups), gk(p.ngroups);
  for (auto& t : p.t) {
    V += t.qty * t.vol; K += t.qty * t.kg;
    if (2 * t.h > p.v.H) tall += t.qty * double(t.l) * t.w;
    if (t.group >= 0) { gv[t.group] += t.qty * t.vol; gk[t.group] += t.qty * t.kg; }
  }
  double g = 0;
  for (int i = 0; i < p.ngroups; i++) g += std::ceil(std::max(gv[i] / p.v.vol, gk[i] / p.v.payload) - 1e-9);
  return std::max({1.0, g, std::ceil(V / p.v.vol - 1e-9), std::ceil(K / p.v.payload - 1e-9), std::ceil(tall / (double(p.v.L) * p.v.W) - 1e-9)});
}

class Worker {
 public:
  Ctx& c;
  const Problem& p;
  Rng r;
  Builder b;
  Balancer bal;
  Sol best, cur;     // best: havuzu bos tam cozum
  double T = 0.02;
  int id;
  ll iters = 0;
  ll quota = 0;     // birikimli is hakki; bir turdaki tasma sonrakinden duser

  Worker(Ctx& C, int i) : c(C), p(C.p), r(1000 + i + 100ull * C.seed), b(C.p, C.clk), bal(C.p), id(i) {}
  ll ops() const { return b.ops + bal.ops; }

  Param randomParam() {
    Param q;
    size_t n = p.t.size();
    static const double Z[] = {0, 0.02, 0.1, 0.4, 1.0};
    q.zw = Z[r.below(5)];
    q.yw = r.u() < .5 ? 0.01 : r.range(0, .3);
    q.ea = r.range(.5, 5);
    q.eb = r.range(.05, .9);
    q.front = r.u() < .4 ? 0 : r.range(-1.2, .4);
    q.capw = r.range(0, .8);
    q.lcap = int(r.range(60, 420)) * U;
    q.side = r.below(3);
    q.bias.assign(n, 1);
    q.quota.assign(n, 1);
    double sg = r.u() < .3 ? 0 : r.range(0, .8);
    for (auto& x : q.bias) x = float(std::exp(sg * (r.u() * 2 - 1)));
    return q;
  }
  void perturb(Param& q) {
    int n = int(p.t.size()), m = 1 + r.below(3);
    for (int i = 0; i < m; i++) {
      switch (r.below(9)) {
        case 0: q.ea = r.range(.5, 5); break;
        case 1: q.eb = r.range(.05, .9); break;
        case 2: q.lcap = int(r.range(60, 420)) * U; break;
        case 3: q.side = r.below(3); break;
        case 4: q.zw = r.u() < .5 ? r.range(0, .1) : r.range(0, 1); break;
        case 5: q.front = r.range(-1.2, .4); break;
        default: q.bias[r.below(n)] *= float(std::exp(r.range(-.9, .9)));
      }
    }
  }
  int pickGroup(const std::vector<int>& av, bool big) {
    std::vector<double> g(p.ngroups, 0);
    double tot = 0;
    for (size_t i = 0; i < av.size(); i++) if (av[i] > 0 && p.t[i].group >= 0) { g[p.t[i].group] += av[i] * c.ic[i]; tot += av[i] * c.ic[i]; }
    if (tot <= 0) return -1;
    if (big) return int(std::max_element(g.begin(), g.end()) - g.begin());
    double u = r.u() * tot;
    for (int i = 0; i < p.ngroups; i++) if (g[i] > 0 && (u -= g[i]) <= 0) return i;
    return int(std::max_element(g.begin(), g.end()) - g.begin());
  }
  void stat(Truck& t) {
    t.kg = t.vol = t.cost = 0;
    for (auto& x : t.a) { t.kg += p.t[x.t].kg; t.vol += p.t[x.t].vol; t.cost += c.ic[x.t]; }
  }
  double costOf(const std::vector<int>& v) const {
    double s = 0;
    for (size_t i = 0; i < v.size(); i++) s += v[i] * c.ic[i];
    return s;
  }

  // Acgozlu tam cozum: her araci birkac denemenin en iyisiyle doldur.
  std::vector<int> greedy(ll opsPerTruck) {
    Sol s;
    std::vector<int> av(p.t.size());
    for (size_t i = 0; i < av.size(); i++) av[i] = p.t[i].qty;
    std::vector<int> unplaced(av.size(), 0);
    while (costOf(av) > 0) {
      Truck bt;
      ll st = ops();
      double left = costOf(av);
      for (int k = 0; k == 0 || (ops() - st < opsPerTruck && !c.clk.over()); k++) {
        Param q = (k == 0 && id == 0) ? Param() : (k > 4 && r.u() < .5 && !bt.a.empty()) ? bt.q : randomParam();
        if (q.bias.empty()) { q.bias.assign(av.size(), 1); q.quota.assign(av.size(), 1); }
        else if (k > 4 && !bt.a.empty()) perturb(q);
        q.group = pickGroup(av, k < 3);
        Truck t;
        t.a = b.run(q, av, nullptr, 0);
        t.q = q;
        stat(t);
        if (t.cost <= bt.cost) continue;
        t.bal = bal.finalize(t.a);
        stat(t);
        if (t.cost > bt.cost) bt = t;
        if (bt.cost >= left - 1e-9) break;
      }
      if (bt.a.empty()) {
        // Hicbir sey girmedi: turleri tek tek dene, giremeyeni ayir.
        bool any = false;
        for (size_t i = 0; i < av.size() && !any; i++) {
          if (!av[i]) continue;
          Param q = randomParam();
          q.group = p.t[i].group;
          std::vector<int> one(av.size(), 0);
          one[i] = 1;
          bt.a = b.run(q, one, nullptr, 0);
          if (bt.a.empty()) { unplaced[i] += av[i]; av[i] = 0; continue; }
          bt.bal = bal.finalize(bt.a);
          bt.q = q;
          if (bt.a.empty()) { unplaced[i] += av[i]; av[i] = 0; } else any = true;
        }
        if (!any) continue;
        stat(bt);
      }
      for (auto& x : bt.a) av[x.t]--;
      s.tr.push_back(bt);
    }
    s.pool.assign(p.t.size(), 0);
    best = s;
    return unplaced;
  }

  void startReduce() {
    cur = best;
    if (cur.tr.size() < 2) return;
    int k = 0;
    if (r.u() < .6) {
      for (size_t i = 1; i < cur.tr.size(); i++) if (cur.tr[i].cost < cur.tr[k].cost) k = int(i);
    } else k = r.below(int(cur.tr.size()));
    for (auto& x : cur.tr[k].a) cur.pool[x.t]++;
    cur.tr.erase(cur.tr.begin() + k);
    cur.pc = costOf(cur.pool);
    T = 0.02;
  }

  Param child(const Truck& t, const std::vector<int>& av) {
    Param q;
    static const double INHERIT[WORKERS] = {.05, .25, .45, .8};  // kesif/somuru portfoyu
    if (r.u() < INHERIT[id] && !t.q.bias.empty()) { q = t.q; perturb(q); } else q = randomParam();
    q.group = r.u() < .85 ? t.q.group : pickGroup(av, false);
    if (q.group < 0) q.group = pickGroup(av, false);
    for (auto& x : q.quota) x = 1;
    return q;
  }

  bool reduceStep() {
    int n = int(cur.tr.size());
    iters++;
    double lim = cur.pc - T * std::log(1 - r.u()) * .5 + 1e-9;
    std::vector<int> av = cur.pool;
    int i = r.below(n);
    double mode = r.u();
    if (mode < .55 || n < 2) {
      for (auto& x : cur.tr[i].a) av[x.t]++;
      Param q = child(cur.tr[i], av);
      double pb = r.range(1, 1.6);
      Param q2 = q;
      for (size_t k = 0; k < av.size(); k++) if (cur.pool[k]) q2.bias[k] *= float(pb);
      const Layout* keep = nullptr;
      int kx = 0;
      if (r.u() < .3) { keep = &cur.tr[i].a; kx = int(r.range(.2, 1.02) * p.v.L); }
      Truck t;
      t.a = b.run(q2, av, keep, kx);
      stat(t);
      double tot = costOf(av);
      if (tot - t.cost > lim) return false;
      t.bal = bal.finalize(t.a);
      stat(t);
      if (tot - t.cost > lim) return false;
      t.q = q;
      for (auto& x : t.a) av[x.t]--;
      cur.tr[i] = t;
      cur.pool = av;
      cur.pc = costOf(av);
    } else {
      int j = r.below(n - 1);
      if (j >= i) j++;
      for (int k : {i, j}) for (auto& x : cur.tr[k].a) av[x.t]++;
      double tot = costOf(av);
      Param q1 = child(cur.tr[i], av), q2 = child(cur.tr[j], av);
      Param qq = q1;
      double pr = r.range(0, .7);
      for (auto& x : qq.quota) if (r.u() < pr) x = float(r.u());
      Truck t1, t2;
      t1.a = b.run(qq, av, nullptr, 0);
      t1.bal = bal.finalize(t1.a);
      stat(t1);
      for (auto& x : t1.a) av[x.t]--;
      if (tot - t1.cost - 2.2 > lim) return false;
      t2.a = b.run(q2, av, nullptr, 0);
      stat(t2);
      if (tot - t1.cost - t2.cost > lim) return false;
      t2.bal = bal.finalize(t2.a);
      stat(t2);
      if (tot - t1.cost - t2.cost > lim) return false;
      t1.q = q1; t2.q = q2;
      for (auto& x : t2.a) av[x.t]--;
      cur.tr[i] = t1; cur.tr[j] = t2;
      cur.pool = av;
      cur.pc = costOf(av);
    }
    if (cur.pc < 1e-9) {
      best = cur;
      return true;
    }
    return false;
  }

  void searchRound(ll budget) {
    quota += budget;
    if (cur.tr.size() + 1 != best.tr.size() || r.u() < .2) startReduce();
    while (best.tr.size() > c.lb && ops() < quota && !c.clk.over()) {
      T = std::max(0.001, T * .9995);
      if (reduceStep()) {
        if (best.tr.size() <= c.lb) break;
        startReduce();
      }
    }
  }

  static double balOf(const Sol& s) {
    double x = 0;
    for (auto& t : s.tr) x += t.bal;
    return x;
  }

  void balanceRound(ll budget) {
    quota += budget;
    for (auto& t : best.tr) {
      Layout a = t.a;
      double s = bal.slide(a, t.bal);
      s = bal.polish(a, s, r, budget / 3 / ll(best.tr.size()));
      if (s < t.bal - 1e-9) { t.a = a; t.bal = s; }
    }
    while (ops() < quota && !c.clk.over()) {
      iters++;
      int n = int(best.tr.size());
      int i = r.below(n);
      std::vector<int> av(p.t.size(), 0);
      if (n < 2 || r.u() < .6) {
        for (auto& x : best.tr[i].a) av[x.t]++;
        Truck t;
        t.q = child(best.tr[i], av);
        t.a = b.run(t.q, av, nullptr, 0);
        if (t.a.size() != best.tr[i].a.size()) continue;
        t.bal = bal.slide(t.a, bal.arrange(t.a));
        // Yakin adaylar kisa ince ayarla yarisa girer (dengede hala kazanc varsa).
        if (t.bal < best.tr[i].bal + .4 && std::fabs(axle(p, best.tr[i].a).lat) > .003 * p.v.latMax)
          t.bal = bal.polish(t.a, t.bal, r, ll(budget / 25));
        if (t.bal < best.tr[i].bal - 1e-9) { stat(t); best.tr[i] = t; }
      } else {
        int j = r.below(n - 1);
        if (j >= i) j++;
        Truck &A = best.tr[i], &B = best.tr[j];
        for (auto& x : A.a) av[x.t]++;
        for (auto& x : B.a) av[x.t]++;
        size_t tot = A.a.size() + B.a.size();
        Truck t1, t2;
        t1.q = child(A, av); t2.q = child(B, av);
        double pr = r.range(0, 1);
        for (auto& x : t1.q.quota) if (r.u() < pr) x = float(r.u());
        t1.a = b.run(t1.q, av, nullptr, 0);
        t1.bal = bal.finalize(t1.a);
        for (auto& x : t1.a) av[x.t]--;
        t2.a = b.run(t2.q, av, nullptr, 0);
        if (t1.a.size() + t2.a.size() != tot || t1.a.empty() || t2.a.empty()) continue;
        t2.bal = bal.arrange(t2.a);
        if (t2.bal >= 100) continue;
        t1.bal = bal.slide(t1.a, t1.bal);
        t2.bal = bal.slide(t2.a, t2.bal);
        if (t1.bal + t2.bal < A.bal + B.bal - 1e-9) { stat(t1); stat(t2); A = t1; B = t2; }
      }
    }
  }
};

// Alt/on kutular once: destek + tahliye koridoru sirasi.
static std::vector<int> loadOrder(const Problem& p, const Layout& a) {
  int n = int(a.size());
  std::vector<int> deg(n, 0), supd(n, 0), out;
  std::vector<std::pair<int, int>> ex, es;  // (once, sonra)
  auto above = [&](int i, int j) {  // j, i'nin ustunde
    if (a[j].z < a[i].z + a[i].dz) return;
    ex.push_back({i, j}); deg[j]++;
    if (a[j].z == a[i].z + a[i].dz) { es.push_back({i, j}); supd[j]++; }
  };
  eachPair(p.v, a, XY, [&](int i, int j) {
    if (ov(a[i].y, a[i].y + a[i].dy, a[j].y, a[j].y + a[j].dy) > 0 && ov(a[i].x, a[i].x + a[i].dx, a[j].x, a[j].x + a[j].dx) > 0) { above(i, j); above(j, i); }
    return true;
  });
  eachPair(p.v, a, YZ, [&](int i, int j) {
    if (ov(a[i].y, a[i].y + a[i].dy, a[j].y, a[j].y + a[j].dy) <= 0 || ov(a[i].z, a[i].z + a[i].dz, a[j].z, a[j].z + a[j].dz) <= 0) return true;
    if (a[j].x >= a[i].x + a[i].dx) { ex.push_back({i, j}); deg[j]++; }
    else if (a[i].x >= a[j].x + a[j].dx) { ex.push_back({j, i}); deg[i]++; }
    return true;
  });
  // Komsuluk listeleri tek dizide.
  struct Adj { std::vector<int> at, to; };
  auto pack = [&](const std::vector<std::pair<int, int>>& e) {
    Adj r{std::vector<int>(n + 1, 0), std::vector<int>(e.size())};
    for (auto& q : e) r.at[q.first + 1]++;
    for (int i = 0; i < n; i++) r.at[i + 1] += r.at[i];
    std::vector<int> pos(r.at.begin(), r.at.end() - 1);
    for (auto& q : e) r.to[pos[q.first]++] = q.second;
    return r;
  };
  const Adj nx = pack(ex), ns = pack(es);
  auto key = [&](int q) { const Box& z = a[q]; return std::make_tuple(deg[q] > 0, -p.t[z.t].stop, z.x, z.z, z.y, q); };
  std::set<decltype(key(0))> hazir;  // tum destekleri yuklenmis kutular
  for (int i = 0; i < n; i++) if (!supd[i]) hazir.insert(key(i));
  while (!hazir.empty()) {
    int bi = std::get<5>(*hazir.begin());
    hazir.erase(hazir.begin());
    out.push_back(bi);
    for (int k = nx.at[bi]; k < nx.at[bi + 1]; k++) {
      int j = nx.to[k];
      if (deg[j] == 1 && !supd[j] && hazir.erase(key(j))) { deg[j] = 0; hazir.insert(key(j)); }
      else deg[j]--;
    }
    for (int k = ns.at[bi]; k < ns.at[bi + 1]; k++) if (--supd[ns.to[k]] == 0) hazir.insert(key(ns.to[k]));
  }
  return out;
}

int main(int argc, char** argv) {
  Ctx c;
  c.clk.t0 = std::chrono::steady_clock::now();
  std::string in, out;
  double limit = 3000;
  for (int i = 1; i < argc; i++) {
    std::string a = argv[i], v;
    size_t e = a.find('=');
    if (a.compare(0, 2, "--") == 0 && e != std::string::npos) { v = a.substr(e + 1); a = a.substr(0, e); }
    else if (a == "--verbose") { c.verbose = true; continue; }
    else if (i + 1 < argc) v = argv[++i];
    if (a == "--input") in = v;
    else if (a == "--seed") c.seed = atoi(v.c_str());
    else if (a == "--output") out = v;
    else if (a == "--time-limit-ms") limit = atof(v.c_str());
    else { std::cerr << "bilinmeyen arguman: " << a << "\n"; return 2; }
  }
  if (in.empty() || out.empty() || !(limit > 0)) {
    std::cerr << "kullanim: run --input <manifest.json> --output <plan.json> [--time-limit-ms 3000]\n";
    return 2;
  }
  try {
    std::ifstream f(in);
    if (!f) throw std::runtime_error("okunamadi: " + in);
    std::stringstream ss;
    ss << f.rdbuf();
    std::string txt = ss.str();
    c.p = load(JParser(txt).document());
  } catch (std::exception& e) {
    std::cerr << e.what() << "\n";
    return 2;
  }
  const Problem& p = c.p;
  c.lb = lowerBound(p);
  // Emniyet tavani: son dogrulama + yazma O(n^2) oldugundan kutu sayisina gore pay ayrilir.
  double nbox = 0;
  for (auto& t : p.t) nbox += t.qty;
  double reserve = std::min(limit * .35, 8e-6 * nbox * nbox / c.lb + 0.02 * nbox);
  c.clk.hard = c.clk.t0 + std::chrono::microseconds(ll(std::max(limit * .3, limit * .88 - 60 - reserve) * 1000));
  double V = 0, K = 0;
  for (auto& t : p.t) { V += t.qty * t.vol / p.v.vol; K += t.qty * t.kg / p.v.payload; }
  double m = std::max({V, K, 1e-9});
  for (auto& t : p.t) c.ic.push_back(std::pow(V / m, 2) * t.vol / p.v.vol + std::pow(K / m, 2) * t.kg / p.v.payload + 1e-4);

  const ll budget = ll(limit * OPS_PER_MS);
  std::vector<std::unique_ptr<Worker>> w;
  for (int i = 0; i < WORKERS; i++) w.emplace_back(new Worker(c, i));
  auto par = [&](auto fn) {
    std::vector<std::thread> th;
    for (int i = 1; i < WORKERS; i++) th.emplace_back([&, i] { fn(*w[i]); });
    fn(*w[0]);
    for (auto& t : th) t.join();
  };
  std::vector<std::vector<int>> un(WORKERS);
  par([&](Worker& x) { un[x.id] = x.greedy(ll(budget * .12 / (std::max(V, K) + 1))); x.quota = std::max(ll(budget * .12), x.ops()); });
  auto unCount = [&](int i) { int s = 0; for (int q : un[i]) s += q; return s; };
  int lead = 0;
  auto elect = [&](bool balance) {
    for (int i = 0; i < WORKERS; i++) {
      auto key = [&](int k) { return std::make_tuple(unCount(k), w[k]->best.tr.size(), balance ? Worker::balOf(w[k]->best) : 0.0); };
      if (key(i) < key(lead)) lead = i;
    }
    for (int i = 0; i < WORKERS; i++)
      if (i != lead && (balance || unCount(i) > unCount(lead) || w[i]->best.tr.size() > w[lead]->best.tr.size())) {
        w[i]->best = w[lead]->best;
        un[i] = un[lead];
      }
  };
  elect(false);
  if (c.verbose) fprintf(stderr, "lb=%g hacim=%.3f kg=%.3f acgozlu=%zu t=%.0f\n", c.lb, V, K, w[lead]->best.tr.size(), c.clk.ms());
  const int SR = 10;
  int k = 0;
  for (; k < SR && w[lead]->best.tr.size() > c.lb && !c.clk.over(); k++) {
    par([&](Worker& x) { x.searchRound(ll(budget * .66 / SR)); });
    elect(false);
    if (c.verbose) {
      fprintf(stderr, "tur %d arac=%zu t=%.0f havuz:", k, w[lead]->best.tr.size(), c.clk.ms());
      for (auto& x : w) fprintf(stderr, " %.4f", x->cur.pc);
      fprintf(stderr, "\n");
    }
  }
  elect(true);
  // Aramadan artan butce dengeye gider; iki tur ust uste kazanc yoksa dur.
  double left = .22 + .066 * (SR - k), prev = Worker::balOf(w[lead]->best);
  auto latLeft = [&]() {
    double x = 0;
    for (auto& t : w[lead]->best.tr) x += std::fabs(axle(p, t.a).lat) / p.v.latMax;
    return x > 0.003 * w[lead]->best.tr.size();
  };
  for (int idle = 0; left > .05 && idle < (latLeft() ? 6 : 2) && !w[lead]->best.tr.empty() && !c.clk.over(); left -= .055) {
    par([&](Worker& x) { x.balanceRound(ll(budget * .055)); });
    elect(true);
    double now = Worker::balOf(w[lead]->best);
    idle = prev - now < 0.004 * w[lead]->best.tr.size() ? idle + 1 : 0;
    prev = now;
  }
  Sol& s = w[lead]->best;
  if (c.verbose) {
    ll o = 0, it = 0;
    for (auto& x : w) { o += x->ops(); it += x->iters; }
    fprintf(stderr, "is=%.1fM iter=%lld denge=%.4f t=%.0f saat-kesmesi=%d\n", o / 1e6, it, Worker::balOf(s), c.clk.ms(), int(c.clk.hit));
  }

  int rc = 0;
  std::map<std::string, int> seq;
  auto inst = [&](const Type& t) { return jesc(t.sku + "#" + std::to_string(++seq[t.sku])); };
  std::ostringstream o;
  auto num = [](double x) { char q[40]; snprintf(q, sizeof q, "%.10g", x); return std::string(q); };
  auto cm = [&](int x) { return num(double(x) / U); };
  std::ostringstream body;
  std::vector<std::string> err(s.tr.size());
  std::vector<std::vector<int>> order(s.tr.size());
  par([&](Worker& x) {
    for (size_t i = x.id; i < s.tr.size(); i += WORKERS) { err[i] = validate(p, s.tr[i].a); order[i] = loadOrder(p, s.tr[i].a); }
  });
  for (size_t i = 0; i < s.tr.size(); i++) {
    const Layout& a = s.tr[i].a;
    if (!err[i].empty()) { std::cerr << "ic dogrulama hatasi, arac " << i + 1 << ": " << err[i] << "\n"; rc = 3; }
    body << (i ? ",\n" : "") << "    {\"truck_index\": " << i + 1 << ", \"placements\": [\n";
    int st = 0;
    for (int q : order[i]) {
      const Box& b = a[q];
      const Type& t = p.t[b.t];
      body << (st ? ",\n" : "") << "      {\"instance_id\": " << inst(t) << ", \"sku\": " << jesc(t.sku) << ", \"stop\": " << t.stop << ", \"load_step\": " << st + 1
           << ", \"x\": " << cm(b.x) << ", \"y\": " << cm(b.y) << ", \"z\": " << cm(b.z) << ", \"dx\": " << cm(b.dx) << ", \"dy\": " << cm(b.dy) << ", \"dz\": " << cm(b.dz)
           << ", \"weight_kg\": " << num(t.kg) << "}";
      st++;
    }
    body << "\n    ]}";
  }
  std::ostringstream up;
  bool first = true;
  for (size_t i = 0; i < p.t.size(); i++)
    for (int k = 0; k < un[lead][i]; k++) { up << (first ? "" : ", ") << inst(p.t[i]); first = false; }
  o << "{\n  \"scenario_id\": " << jesc(p.id) << ",\n  \"solver_name\": \"mm-blok-lns\",\n  \"runtime_ms\": " << ll(c.clk.ms() + .5) << ",\n  \"trucks\": [\n" << body.str() << "\n  ],\n  \"unplaced\": [" << up.str() << "]\n}\n";
  std::ofstream f(out);
  f << o.str();
  f.close();
  if (!f) { std::cerr << "yazilamadi: " << out << "\n"; return 2; }
  return rc;
}
