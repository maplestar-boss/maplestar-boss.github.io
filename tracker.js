// 技能倒數與提醒。看到新的施放就重新起算，不自己猜下一輪：boss 前面沒人時不會放招，
// 所以倒數歸零代表「隨時會放」，不是「剛放了」。
// 時間一律是秒，由呼叫端傳入 now。
(function (root) {
  "use strict";

  // period 週期、lasts 效果持續（秒，0 = 不顯示）。stop 效果還在就不能打；watch 空檔算到這幾招
  // 最早的那一招；from 血量到這裡以下才會放；manual 遊戲沒有文字可認，只能手動點；icon 沒有文字，認的是頭上的圖示；varies 間隔不固定，period 是最短的那個；gates [關卡, 提早幾個百分點說, 要說的話]；
  // waves 要數第幾波的招式，full 幾波算滿；
  // early 有沒有可能不到一輪就提早放；tip 選這隻王時設定頁要說明的事
  const BOSSES = [
    {
      name: "西格諾斯",
      skills: [
        { name: "反盾", period: 80, lasts: 15 },
        { name: "變豬", period: 60, lasts: 0 },
        { name: "鎖潛", period: 90, lasts: 60, from: 50 },
        { name: "活屍", period: 60, lasts: 10 },
        { name: "傳送", period: 90, lasts: 0 },
        { name: "米哈逸", period: 70, lasts: 10, manual: true },
      ],
      early: true,  // 團長倒下後反盾會提早
      guards: true,  // 團長和神獸的血條會取代她的
      // 10% 沒秒掉會回到半血。抓得比較早，因為實戰影片裡有半秒內從 15% 打穿的
      stop: ["反盾", "米哈逸"], watch: ["反盾", "變豬", "鎖潛", "傳送"],
      gates: [[50, 3, "快到 50%，準備鎖潛活屍"], [10, 6, "快到 10%，小心回血"]],
      waves: "", full: 0,
      tip: "打團長、被傳走、團長剛倒下時看不到女皇的血條，這段時間認不到反盾、變豬、鎖潛，要自己點技能格。"
        + "最容易漏的是團長剛倒下時的反盾：看到她放就點「反盾」。",
    },
    {
      name: "凡雷恩",
      skills: [
        { name: "反盾", period: 70, lasts: 10 },
        { name: "叫小怪", period: 90, lasts: 0, from: 60 },
        { name: "鎖潛", period: 90, lasts: 60, from: 45 },
        { name: "消技", period: 60, lasts: 0 },
        { name: "小黑屋", period: 90, lasts: 0 },
      ],
      early: false,
      stop: ["反盾"], watch: ["反盾", "鎖潛", "小黑屋"],
      gates: [[60, 3, "快到 60%，停手等小怪"], [45, 3, "快到 45%，準備鎖潛"]],
      waves: "叫小怪", full: 7,
    },
    {
      // 招式沒有通知文字可認，只提醒血量關卡的全圖殺
      name: "阿卡伊農",
      skills: [],
      early: false, stop: [], watch: [],
      gates: [[80, 5, "快到 80%，準備擋全圖殺"], [60, 5, "快到 60%，準備擋全圖殺"],
        [40, 5, "快到 40%，準備擋全圖殺"], [20, 5, "快到 20%，全圖殺會連放兩次"]],
      waves: "", full: 0,
      noNotice: true,  // 血條下面沒有「Boss通知」欄
      once: true,      // 每關整場只放一次，回血再跌下來不會再放
    },
    {
      name: "皮卡啾（普通）",
      skills: [{ name: "反盾", period: 43, lasts: 30, manual: true }],  // 兩場影片量到 43–45 秒一輪
      early: false, stop: ["反盾"], watch: ["反盾"], gates: [], waves: "", full: 0,
      any: true,
      part: "雕像",  // 雕像、女神像和本體共用一條多層血條，最後的紅色那層才是本體
      tip: "無法自動辨識技能，反盾要手動點：看到本體頭上亮起藍紫色圖示就點「反盾」，每次放都要點。"
        + "倒數是用沒被消掉的反盾算的，被魔消或偷走的話，「停手」秒數不準，看圖示有沒有消失。",
    },
    {
      name: "新東京杜納斯（一階秋葉原）",
      // 三場影片共 51 次：盾亮 11–21 秒，兩次之間 41–129 秒，不是固定的，所以不能點一次就一直循環
      skills: [{ name: "反盾", period: 41, lasts: 20, from: 95, icon: true, varies: true }],
      early: false, stop: ["反盾"], watch: ["反盾"],
      gates: [[95, 1, "快到 95%，準備第一次反盾"]],  // 兩場影片是跌破 95% 後約 1 秒和 13 秒放第一次
      waves: "", full: 0,
      any: true,
      single: true,  // 只有紅色這一條血，右邊的綠色是空的部分，不是下一條
      tip: "看到杜納斯頭上亮起紫色盾牌會自動記錄反盾。離他太遠看不到、或盾牌被擋住時認不到，要自己點「反盾」；秒數不準也可以點一下重新起算。"
        + "第一次在血量跌破 95% 後放，快到時會提醒。之後兩次最少隔 41 秒，但有時會隔到兩分鐘，顯示「隨時」之後就要一直注意頭上。",
    },
    {
      name: "只看血量（任何王）",
      skills: [],
      early: false, stop: [], watch: [], gates: [], waves: "", full: 0,
      any: true,
    },
  ];
  const SELF_ONLY = ["傳送", "小黑屋"];  // 只看得到自己中的
  const HOLD = 10;    // 文字消失超過這麼久再出現才算新的一次；隊友的時間差在這之內也當成同一次
  const LIT = 30;     // 通知最久亮過 23.5 秒，離上次施放比這短的一定是同一次
  const AWAY = 3;     // 血條消失超過這麼久再出現，當作剛從別張地圖回來
  const BACK = 2;     // 剛回來這幾秒內，遊戲會把上一則舊通知亮著重播一次
  const BURST = 30;   // 收尾爆發要的空檔：惡殺綁 8 秒接魔消，再加跑位
  const MISSED = 15;  // SELF_ONLY 的招式過這麼久沒看到就是別人中了，不再等它
  const FORGET = 100; // 逾時這麼久就是上一場的記錄，當作沒記錄過

  class Tracker {
    constructor(boss = BOSSES[0]) {
      this.boss = boss;
      this.byName = new Map(boss.skills.map((s) => [s.name, s]));
      this.cast = new Map();
      this.seen = new Map();
      this.warned = new Map();  // 已經提醒過的是哪一次施放
      this.gates = new Set();
      this.percent = null;
      this.low = Infinity;      // 這一場打到過的最低血量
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
        const skill = this.byName.get(name);
        if (!skill) continue;
        // 圖示跟著效果一起消失，也不會重播，效果結束後再看到就是新的一次
        const same = skill.icon ? skill.lasts + 2 : replay ? skill.period - HOLD : LIT;
        if (now - (this.seen.get(name) ?? -Infinity) > HOLD && now - (this.cast.get(name) ?? -Infinity) > same) {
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

    // 到時間後又過了幾秒還沒看到新的一次，沒看過是 Infinity
    late(name, now) {
      return this.cast.has(name) ? now - this.cast.get(name) - this.byName.get(name).period : Infinity;
    }

    // 這招的記錄狀態。missing 沒記錄到、late 到時間很久了還沒看到，兩種都可能是漏認；
    // later 血量還沒到不會放；其餘都是有記錄到
    state(name, now) {
      const skill = this.byName.get(name), late = this.late(name, now);
      if (late >= FORGET) return skill.manual ? "manual" : this.low > skill.from ? "later" : "missing";
      if (this.activeLeft(name, now) > 0) return "active";
      if (late > MISSED && !skill.varies) return "late";
      if (late >= 0) return "due";
      return late >= -10 ? "soon" : now - this.cast.get(name) < 3 ? "fresh" : "";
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
      if (!watch.length) return { level: "info", text: this.boss.gates.length ? "快到血量關卡會提醒" : "只偵測血量" };
      const unknown = watch.filter((n) => !this.cast.has(n) && !SELF_ONLY.includes(n)
        && !(this.low > this.byName.get(n).from));
      const manual = watch.every((n) => this.byName.get(n).manual);
      if (unknown.length && manual) return { level: "info", text: `認不到${unknown.join("、")}，看到請手動點` };
      if (unknown.length) return { level: "info", text: `還沒記錄到${unknown.join("、")}` };

      const watched = watch.filter((n) => this.cast.has(n)
        && !(SELF_ONLY.includes(n) && now - this.cast.get(n) > this.byName.get(n).period + MISSED));
      if (!watched.length) return { level: "info", text: `${watch.join("、")}會自動倒數` };
      const due = watched.filter((n) => this.left(n, now) <= 0);
      if (due.length) {
        return { level: "warn", text: `隨時會${due.slice(0, 2).join("、")}${due.length > 2 ? "等" : ""}${manual ? "，放了要點" : ""}` };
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
      if (percent > 90) this.wave = 0;  // 重打一場
      this.low = percent > 90 ? percent : Math.min(this.low, percent);
      for (const [gate, lead, text] of this.boss.gates) {
        if (percent > (this.boss.once ? 90 : Math.min(99, gate + lead + 5))) this.gates.delete(gate);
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
