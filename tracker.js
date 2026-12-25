// 技能倒數與提醒。看到新的施放就重新起算，不自己猜下一輪：boss 前面沒人時不會放招，
// 所以倒數歸零代表「隨時會放」，不是「剛放了」。
// 時間一律是秒，由呼叫端傳入 now。
(function (root) {
  "use strict";

  // period 週期、lasts 效果持續（秒，0 = 不顯示）。stop 效果還在就不能打；watch 空檔算到這幾招
  // 最早的那一招；lockAt 血量到這裡以下才會放鎖潛；gates [關卡, 提早幾個百分點說, 要說的話]；
  // room 房號後綴，同名招式秒數不同，不同王不能混在一起；waves 要數第幾波的招式，full 幾波算滿；
  // early 有沒有可能不到一輪就提早放
  const BOSSES = [
    {
      name: "西格諾斯",
      skills: [
        { name: "反盾", period: 80, lasts: 15 },
        { name: "變豬", period: 60, lasts: 0 },
        { name: "鎖潛", period: 90, lasts: 60 },
        { name: "活屍", period: 60, lasts: 10 },
        { name: "傳送", period: 90, lasts: 0 },
        { name: "米哈逸", period: 70, lasts: 10 },
      ],
      early: true,  // 團長倒下後反盾會提早
      guards: true,  // 團長和神獸的血條會取代她的
      // 10% 沒秒掉會回到半血。抓得比較早，因為實戰影片裡有半秒內從 15% 打穿的
      stop: ["反盾", "米哈逸"], watch: ["反盾", "變豬", "鎖潛", "傳送"], lockAt: 50,
      gates: [[50, 3, "快到 50%，準備鎖潛活屍"], [10, 6, "快到 10%，小心回血"]],
      room: "", waves: "", full: 0,
    },
    {
      name: "凡雷恩",
      skills: [
        { name: "反盾", period: 70, lasts: 10 },
        { name: "叫小怪", period: 90, lasts: 0 },
        { name: "鎖潛", period: 90, lasts: 60 },
        { name: "消技", period: 60, lasts: 0 },
        { name: "小黑屋", period: 90, lasts: 0 },
      ],
      early: false,
      stop: ["反盾"], watch: ["反盾", "鎖潛", "小黑屋"], lockAt: 45,
      gates: [[60, 3, "快到 60%，停手等小怪"], [45, 3, "快到 45%，準備鎖潛"]],
      room: "/vonleon", waves: "叫小怪", full: 7,
    },
    {
      // 招式沒有通知文字可認，只提醒血量關卡的全圖殺
      name: "阿卡伊農",
      skills: [],
      early: false, stop: [], watch: [], lockAt: 0,
      gates: [[80, 5, "快到 80%，準備擋全圖殺"], [60, 5, "快到 60%，準備擋全圖殺"],
        [40, 5, "快到 40%，準備擋全圖殺"], [20, 5, "快到 20%，全圖殺會連放兩次"]],
      room: "/akairon", waves: "", full: 0,
      noNotice: true,  // 血條下面沒有「Boss通知」欄
      once: true,      // 每關整場只放一次，回血再跌下來不會再放
    },
  ];
  const SELF_ONLY = ["傳送", "小黑屋"];  // 只看得到自己中的
  const HOLD = 10;    // 文字消失超過這麼久再出現才算新的一次；隊友的時間差在這之內也當成同一次
  const LIT = 30;     // 通知最久亮過 23.5 秒，離上次施放比這短的一定是同一次
  const AWAY = 3;     // 血條消失超過這麼久再出現，當作剛從別張地圖回來
  const BACK = 2;     // 剛回來這幾秒內，遊戲會把上一則舊通知亮著重播一次
  const BURST = 30;   // 收尾爆發要的空檔：惡殺綁 8 秒接魔消，再加跑位
  const MISSED = 15;  // SELF_ONLY 的招式過這麼久沒看到就是別人中了，不再等它

  class Tracker {
    constructor(boss = BOSSES[0]) {
      this.boss = boss;
      this.byName = new Map(boss.skills.map((s) => [s.name, s]));
      this.cast = new Map();
      this.seen = new Map();
      this.warned = new Map();  // 已經提醒過的是哪一次施放
      this.gates = new Set();
      this.percent = null;
      this.locks = false;       // 打到過 lockAt，鎖潛才會出現
      this.wave = 0;            // 小怪叫到第幾波
      this.fullSaid = false;
      this.visibleAt = this.backAt = -Infinity;
    }

    mark(name, now) {
      if (name === this.boss.waves) {
        const last = this.cast.get(name);
        if (last === undefined) this.wave = 1;
        else if (now > last + HOLD) {  // 中間沒看到的照間隔補上
          this.wave += Math.max(1, Math.round((now - last) / this.byName.get(name).period));
        }
      }
      this.cast.set(name, now);
    }

    // 這一格看到的招式（可能包含不計時的），回傳新施放的。visible 是畫面上有沒有 boss 的血條
    feed(names, now, visible = true) {
      if (visible) {
        if (now - this.visibleAt > AWAY) this.backAt = now;
        this.visibleAt = now;
      }
      // 剛從別張地圖回來時，遊戲會把上一則舊通知亮著重播一次
      const replay = !this.boss.early && now - this.backAt < BACK;
      const fresh = [];
      for (const name of names) {
        if (!this.byName.has(name)) continue;
        if (now - (this.seen.get(name) ?? -Infinity) > HOLD
            && now - (this.cast.get(name) ?? -Infinity) > (replay ? this.byName.get(name).period - HOLD : LIT)) {
          this.mark(name, now);
          fresh.push(name);
        }
        this.seen.set(name, now);
      }
      return fresh;
    }

    ages(now) {
      const out = {};
      for (const [name, cast] of this.cast) {
        const age = Math.floor((now - cast) * 10) / 10;  // 捨去，不然互傳會越推越早
        if (age <= this.byName.get(name).period + MISSED) out[name] = age;
      }
      return out;
    }

    merge(ages, now) {
      const fresh = [];
      for (const [name, age] of Object.entries(ages)) {
        const cast = now - age, mine = this.cast.get(name);
        if (mine === undefined || cast > mine + HOLD) {
          this.mark(name, cast);
          fresh.push(name);
        } else if (mine - HOLD <= cast && cast < mine) {
          if (this.warned.get(name) === mine) this.warned.set(name, cast);
          this.mark(name, cast);
        }
      }
      return fresh;
    }

    // 還剩幾秒：沒看過是 null，過了時間停在 0
    left(name, now) {
      return this.cast.has(name) ? Math.max(0, this.cast.get(name) + this.byName.get(name).period - now) : null;
    }

    activeLeft(name, now) {
      return this.cast.has(name) ? Math.max(0, this.cast.get(name) + this.byName.get(name).lasts - now) : 0;
    }

    due(lead, now) {
      const names = this.boss.skills.map((s) => s.name).filter((n) => {
        const left = this.left(n, now);
        return left && left <= lead && this.warned.get(n) !== this.cast.get(n);
      });
      for (const n of names) this.warned.set(n, this.cast.get(n));
      return names;
    }

    // 現在能不能打：{level: danger|warn|info|good, text}
    window(now) {
      const reflect = this.boss.stop.filter((n) => this.activeLeft(n, now) > 0);
      if (reflect.length) {
        const seconds = Math.ceil(Math.max(...reflect.map((n) => this.activeLeft(n, now))));
        return { level: "danger", text: `${reflect.join("、")}中，停手 ${seconds} 秒` };
      }
      const { watch } = this.boss;
      if (!watch.length) return { level: "info", text: "快到血量關卡會提醒" };
      const unknown = watch.filter((n) => !this.cast.has(n) && !SELF_ONLY.includes(n)
        && (n !== "鎖潛" || this.locks));
      if (unknown.length) return { level: "info", text: `等${unknown.join("、")}施放` };

      const watched = watch.filter((n) => this.cast.has(n)
        && !(SELF_ONLY.includes(n) && now - this.cast.get(n) > this.byName.get(n).period + MISSED));
      const due = watched.filter((n) => this.left(n, now) <= 0);
      if (due.length) {
        return { level: "warn", text: `隨時會${due.slice(0, 2).join("、")}${due.length > 2 ? "等" : ""}` };
      }
      const seconds = Math.min(...watched.map((n) => this.left(n, now)));
      const good = seconds >= BURST;
      return { level: good ? "good" : "info", text: `${good ? "可爆發" : "可輸出"} ${Math.ceil(seconds)} 秒` };
    }

    // 只能餵 boss 的血量，不能餵團長的。快到關卡時回傳要說的話，每次跌近只說一次
    hpAlert(percent) {
      const previous = this.percent;
      this.percent = percent;
      if (previous === null || Math.abs(previous - percent) > 5) return null;
      if (percent <= this.boss.lockAt) this.locks = true;
      else if (percent > 90) { this.locks = false; this.wave = 0; }  // 重打一場
      for (const [gate, lead, text] of this.boss.gates) {
        if (percent > (this.boss.once ? 90 : gate + lead + 5)) this.gates.delete(gate);
        else if (percent <= gate + lead && !this.gates.has(gate)) {
          // 進出黑畫面時會有一兩格讀太低。整場只提醒一次的話不能因此當作過關，不然真的快到時就不說了
          if (percent > gate || !this.boss.once) this.gates.add(gate);
          if (percent > gate) return text;
        }
      }
      return null;
    }

    // 小怪叫滿時回傳要說的話，只說一次
    waveAlert() {
      const full = this.boss.full > 0 && this.wave >= this.boss.full, said = this.fullSaid;
      this.fullSaid = full;
      return full && !said ? `小怪已叫 ${this.wave} 波，應該滿了` : null;
    }
  }

  const api = { BOSSES, MISSED, Tracker };
  if (typeof module !== "undefined") module.exports = api;
  else root.BossTracker = api;
})(typeof self !== "undefined" ? self : this);
