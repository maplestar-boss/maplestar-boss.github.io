// 從遊戲畫面讀血條與技能文字。img 是 {data, width, height}，data 為 RGBA（就是 ImageData）。
(function (root) {
  "use strict";

  // 血條最暗處的紅色主導度 112、空白處 1，取 60 兩邊都安全；有血條時覆蓋率最低 0.71，沒有時最高 0.38
  const MIN_COLOUR = 60, MIN_RED = 90, NEUTRAL = 18, EMPTY = [35, 205];
  const MIN_COVERAGE = 0.55, MAX_GAP = 4;

  const isRed = (r, g, b) => r - Math.max(g, b) >= MIN_COLOUR && r >= MIN_RED;
  const isColoured = (r, g, b) => {
    const high = Math.max(r, g, b);
    return high - Math.min(r, g, b) >= MIN_COLOUR && high >= MIN_RED;
  };
  const isEmpty = (r, g, b) => {
    const high = Math.max(r, g, b), low = Math.min(r, g, b);
    return high - low <= NEUTRAL && low >= EMPTY[0] && high <= EMPTY[1];
  };

  function rowMask(img, y, x0, x1, test) {
    const out = new Uint8Array(x1 - x0);
    let p = (y * img.width + x0) * 4;
    for (let i = 0; i < out.length; i++, p += 4) {
      out[i] = test(img.data[p], img.data[p + 1], img.data[p + 2]) ? 1 : 0;
    }
    return out;
  }

  // 填滿與空白的交界是抗鋸齒的，那一兩個像素兩邊都不像，要補起來
  function closeGaps(row) {
    let gap = -1;
    for (let i = 0; i < row.length; i++) {
      if (!row[i]) { if (gap < 0) gap = i; continue; }
      if (gap > 0 && i - gap <= MAX_GAP) row.fill(1, gap, i);
      gap = -1;
    }
    return row;
  }

  function longestRun(row) {
    let best = [0, 0], start = -1;
    for (let i = 0; i <= row.length; i++) {
      if (i < row.length && row[i]) { if (start < 0) start = i; continue; }
      if (start >= 0 && i - start > best[1]) best = [start, i - start];
      start = -1;
    }
    return best;
  }

  const median = (values) => {
    const s = Array.from(values).sort((a, b) => a - b), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const percentile = (values, q) => {
    const s = Array.from(values).sort((a, b) => a - b);
    return s[Math.round((s.length - 1) * q)];
  };

  // 找 boss 的血條，回傳比例 {x, y, w, h}；找不到回 null。血量要夠多才有紅色可認
  function findBar(img) {
    const { width, height, data } = img;
    const fills = [];
    for (let y = 0; y < Math.floor(height * 0.22); y++) {
      fills.push(longestRun(closeGaps(rowMask(img, y, 0, width, isRed))));
    }
    const longest = Math.max(0, ...fills.map((f) => f[1]));
    if (longest < width * 0.15) return null;

    // 紅色差不多長的幾列裡，挑空白段也最完整的：隊友名條常蓋住血條上半截
    let best = 0, end = 0;
    fills.forEach(([from, length], y) => {
      if (length < longest * 0.98) return;
      const track = closeGaps(rowMask(img, y, 0, width, (r, g, b) => isRed(r, g, b) || isEmpty(r, g, b)));
      let to = from + length;
      while (to < width && track[to]) to++;
      if (to > end) { best = y; end = to; }
    });
    const [start, fill] = fills[best];

    // 右端的外框要排除：取跟空白段同色、最長的那一段
    const px = (x) => { const p = (best * width + x) * 4; return [data[p], data[p + 1], data[p + 2]]; };
    const empty = [];
    for (let x = start; x < end; x++) if (isEmpty(...px(x))) empty.push(px(x));
    if (empty.length) {
      const base = [0, 1, 2].map((c) => median(empty.map((e) => e[c])));
      const close = new Uint8Array(end - start);
      for (let x = start; x < end; x++) {
        close[x - start] = px(x).every((v, c) => Math.abs(v - base[c]) <= 20) ? 1 : 0;
      }
      const run = longestRun(close);
      if (run[1]) end = start + run[0] + run[1];
    }
    // 血條固定佔畫面寬的 57–60%。短了代表被特效或視窗蓋住，量出來的位置不能用，等下一格
    if (end - start < width * 0.53 || end - start > width * 0.65) return null;

    const aligned = (i) => fills[i] && fills[i][1] >= fill * 0.8 && Math.abs(fills[i][0] - start) < fill * 0.1;
    let first = best, last = best;
    while (aligned(first - 1)) first--;
    while (aligned(last + 1)) last++;
    return { x: start / width, y: first / height, w: (end - start) / width, h: (last + 1 - first) / height };
  }

  // 還沒定位到血條時先用這個：16:9 全螢幕的標準位置
  const USUAL = { x: 421 / 1920, y: 14 / 1080, w: 1156 / 1920, h: 22 / 1080 };

  // 單獨一格可能被特效蓋住而量歪，取最近幾次定位的中位數
  const steady = (boxes) => Object.fromEntries(
    ["x", "y", "w", "h"].map((k) => [k, percentile(boxes.map((b) => b[k]), 0.5)]));

  const toPixels = (r, img) => {
    const x0 = Math.round(r.x * img.width), y0 = Math.round(r.y * img.height);
    return [x0, y0, Math.min(img.width, Math.max(x0 + 1, Math.round((r.x + r.w) * img.width))),
      Math.min(img.height, Math.max(y0 + 1, Math.round((r.y + r.h) * img.height)))];
  };

  // 剩餘血量百分比；畫面上沒有血條回 null
  function readBar(img, bar) {
    const [x0, y0, x1, y1] = toPixels(bar, img);
    const lengths = [];
    let covered = 0;
    for (let y = y0; y < y1; y++) {
      const filled = rowMask(img, y, x0, x1, isColoured);
      const empty = rowMask(img, y, x0, x1, isEmpty);
      for (let i = 0; i < filled.length; i++) covered += filled[i] | empty[i];
      lengths.push(longestRun(closeGaps(filled))[1]);
    }
    if (covered / ((x1 - x0) * (y1 - y0)) < MIN_COVERAGE) return null;
    return 100 * median(lengths) / (x1 - x0);
  }

  // 不管是哪隻王，血條的位置比例和外面那圈灰框都一樣，只有顏色不同。回傳血條的方框，可能有好幾個候選。
  // 唯一的變數是視窗標題列有多高，從矮到高試一遍。單位同樣是 1080p 的像素
  const isFrame = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) <= 30 && Math.min(r, g, b) >= 90;
  function findFrames(img) {
    const { width, height } = img, found = [];
    for (let title = 0; title < height * 0.08; title += Math.max(1, Math.round(height / 720))) {
      const unit = Math.min((height - title) / 1080, width / 1920);
      const x0 = Math.round(width / 2 - 539 * unit), x1 = Math.round(width / 2 + 617 * unit);
      const y0 = Math.round(title + 14 * unit), y1 = Math.round(title + 36 * unit);
      const line = (from, to) => {  // 框線很細，縮放後會差一個像素，取附近最完整的一列
        let most = 0;
        for (let y = Math.max(0, Math.round(from)); y <= Math.round(to); y++) most = Math.max(most, count(img, y, x0, x1, isFrame));
        return most / (x1 - x0);
      };
      const score = line(y0 - 5 * unit, y0 - 2 * unit) + line(y1 + 2 * unit, y1 + 6 * unit);
      if (score >= 0.9) found.push({ score, x0, y0, x1, y1 });
    }
    return found;
  }

  const isGold = (r, g, b) => r > 110 && g > r * 0.6 && r - b > 70;
  const count = (img, y, x0, x1, test) =>
    rowMask(img, y, Math.round(x0), Math.round(x1), test).reduce((a, b) => a + b, 0);

  // 血條真正的上緣。小地圖常蓋住上半截，量到的會偏低，所以從金色「Boss通知」標籤往回推：
  // 標籤固定在上緣下方 32 個單位（兩種字型、五場影片都在 31–34）。沒有標籤就用量到的
  function barTop(img, bar) {
    const [bx0, by0, bx1, by1] = toPixels(bar, img), unit = (bx1 - bx0) / 1156;
    for (let y = by1; y < Math.min(img.height, by0 + 60 * unit); y++) {
      if (count(img, y, bx0 + 14 * unit, bx0 + 106 * unit, isGold) >= 3) {
        const top = y - 32 * unit;
        return Math.abs(top - by0) > 6 * unit ? top : by0;  // 標籤邊緣會糊，差一點點就信量到的
      }
    }
    return by0;
  }

  // 任何王的血量：{hp, more, red, box}，box 是血條位置，沒有血條回 null。有些王的血條分好幾層，打完一層露出下一層的顏色，
  // 這時 hp 是目前這一層剩多少，more 是 true（畫面上看不出總共幾層）。red 是目前這一層是不是紅的
  function readAny(img) {
    // 通知欄也有一樣的灰框，所以裡面像不像血條也要算分
    const reads = findFrames(img).map((frame) => ({ ...readFrame(img, frame), frame }))
      .filter((r) => r.fit >= 0.6 && r.hp > 0);
    if (!reads.length) return null;
    const { hp, more, red, frame } = reads.reduce((a, b) => (b.fit * 2 + b.frame.score > a.fit * 2 + a.frame.score ? b : a));
    const { x0, y0, x1, y1 } = frame, { width, height } = img;
    return { hp, more, red, box: { x: x0 / width, y: y0 / height, w: (x1 - x0) / width, h: (y1 - y0) / height } };
  }

  function readFrame(img, frame) {
    const { data, width } = img;
    // 每一直行是什麼顏色：0–35 是色相（一格 10 度），-1 是灰色空白，-2 都不像
    const hues = [], all = new Float32Array(36);
    let empty = 0;
    for (let x = frame.x0; x < frame.x1; x++) {
      const votes = new Map();
      for (let y = frame.y0 + 1; y < frame.y1 - 1; y++) {
        const p = (y * width + x) * 4, r = data[p], g = data[p + 1], b = data[p + 2];
        let hue = isEmpty(r, g, b) ? -1 : -2;
        if (isColoured(r, g, b)) {
          const high = Math.max(r, g, b), span = high - Math.min(r, g, b);
          const turn = high === r ? (g - b) / span : high === g ? 2 + (b - r) / span : 4 + (r - g) / span;
          hue = Math.round(turn * 6 + 36) % 36;
        }
        votes.set(hue, (votes.get(hue) ?? 0) + 1);
      }
      let [hue, most] = [...votes].reduce((a, b) => (b[1] > a[1] ? b : a));
      if (hue >= 0) most += (votes.get((hue + 1) % 36) ?? 0) + (votes.get((hue + 35) % 36) ?? 0);
      if (hue >= 0 && most < (frame.y1 - frame.y0 - 2) * 0.7) hue = -2;  // 整行同色才是血條，通知欄的金色字不是
      hues.push(hue);
      if (hue >= 0) all[hue]++;
      else if (hue === -1) empty++;
    }
    const near = (a, b) => a >= 0 && Math.min((a - b + 36) % 36, (b - a + 36) % 36) <= 2;
    const main = (except) => {  // 佔最多直行的顏色
      let best = -1, most = 0;
      for (let h = 0; h < 36; h++) {
        let n = 0;
        for (let k = 0; k < 36; k++) if (near(k, h) && !near(except, k)) n += all[k];
        if (n > most) { most = n; best = h; }
      }
      return [best, most];
    };
    const [one] = main(-1), [two, twoSize] = main(one);
    // 左邊是 a、右邊是 b 的話，分界在哪裡最合理
    const split = (a, b) => {
      const isB = (h) => (b === -1 ? h === -1 : near(h, b));
      let score = hues.filter(isB).length, best = [score, 0];
      hues.forEach((h, i) => {
        score += near(h, a) - isB(h);
        if (score > best[0]) best = [score, i + 1];
      });
      return { fit: best[0] / hues.length, at: best[1], more: b !== -1, main: a };
    };
    const ways = [split(one, -1)];
    if (twoSize > empty) ways.push(split(one, two), split(two, one));
    const found = ways.reduce((a, b) => (b.fit > a.fit ? b : a));
    // main 是一段範圍的中心，會偏掉幾格，要看範圍內最多的那個色相才準
    const peak = all.reduce((best, n, h) => (near(h, found.main) && n > (all[best] ?? 0) ? h : best), -1);
    return { fit: found.fit, hp: 100 * found.at / hues.length, more: found.more && found.at < hues.length, red: near(peak, 0) };
  }

  // 這條血是不是 boss 本人的：女皇、凡雷恩下面一直有「Boss通知」欄，團長沒有。
  // 金色標籤加上欄位下緣橫貫的灰線才算，只看金色會把場景裡的金色花紋當成標籤。
  // 標籤和文字的位置都用血條推算，單位是 1080p 全螢幕的像素（血條寬 1156）
  function isQueen(img, bar) {
    const [bx0, , bx1] = toPixels(bar, img), by0 = barTop(img, bar);
    const unit = (bx1 - bx0) / 1156;
    const grey = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) <= 30 && Math.min(r, g, b) >= 80;
    let goldRows = 0, line = 0;
    for (let y = Math.round(by0 + 26 * unit); y < Math.min(img.height, by0 + 72 * unit); y++) {
      if (count(img, y, bx0 + 14 * unit, bx0 + 106 * unit, isGold) >= 3) goldRows++;
      if (y > by0 + 50 * unit) line = Math.max(line, count(img, y, bx0, bx0 + 290 * unit, grey) / (290 * unit));
    }
    return goldRows >= 8 * unit && line >= 0.6;
  }

  // 不是女皇的血條時，現在這條是誰的，都不像就回 null。用血條顏色（色相角度）認。
  // 傳送到別張地圖時，背景的樹和天空也會湊成一條讀得出百分比的「血條」，但顏色很雜，
  // 所以要求有色的像素八成以上是同一個顏色
  const GUARDS = [["米哈逸", 60, 92], ["伊麗娜", 92, 140], ["鷹眼", 185, 225], ["伊卡勒特", 262, 305]];
  function guardName(img, bar) {
    const [x0, y0, x1, y1] = toPixels(bar, img), { data, width } = img;
    const hits = GUARDS.map(() => 0);
    let total = 0, red = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = (y * width + x) * 4, r = data[p], g = data[p + 1], b = data[p + 2];
      if (!isColoured(r, g, b)) continue;
      const high = Math.max(r, g, b), span = high - Math.min(r, g, b);
      const hue = 60 * (high === r ? (g - b) / span : high === g ? 2 + (b - r) / span : 4 + (r - g) / span);
      total++;
      if (Math.abs(hue) < 20) red++;
      GUARDS.forEach(([, low, top], i) => { if (hue >= low && hue < top) hits[i]++; });
    }
    if (total < (y1 - y0) * 2) return null;
    const found = hits.findIndex((n) => n >= total * 0.8);
    if (found >= 0) return GUARDS[found][0];
    if (red < total * 0.8) return null;
    // 奧茲和神獸都是紅的，看頭像分：奧茲是紅頭髮。小地圖會蓋住血條左端，左右多留一點
    const unit = bar.w * width / 1156, left = bar.x * width, bottom = (bar.y + bar.h) * img.height;
    let size = 0, hair = 0;
    for (let y = Math.round(bottom + 9 * unit); y < Math.min(img.height, Math.round(bottom + 33 * unit)); y++) {
      for (let x = Math.max(0, Math.round(left - 110 * unit)); x < Math.round(left - 20 * unit); x++) {
        const p = (y * width + x) * 4;
        size++;
        if (data[p] - Math.max(data[p + 1], data[p + 2]) >= 25) hair++;
      }
    }
    return size && hair >= size * 0.2 ? "奧茲" : "神獸";
  }

  // 血條重新出現時，遊戲會用暗灰色重播上一則舊通知。拿金色標籤的亮度當基準來分
  function isFresh(img, bar) {
    const [bx0, , bx1] = toPixels(bar, img), by0 = barTop(img, bar);
    const unit = (bx1 - bx0) / 1156;
    const gold = [], text = [];
    for (let y = Math.round(by0 + 35 * unit); y < Math.min(img.height, by0 + 56 * unit); y++) {
      for (let x = Math.round(bx0 + 14 * unit); x < bx0 + 266 * unit; x++) {
        const p = (y * img.width + x) * 4;
        if (x < bx0 + 104 * unit) gold.push(img.data[p]);
        else if (x > bx0 + 121 * unit) text.push(Math.min(img.data[p], img.data[p + 1], img.data[p + 2]));
      }
    }
    return text.length > 0 && percentile(text, 0.98) >= percentile(gold, 0.98);
  }

  // 每一格各蓋到哪些像素、各佔多少。格子不是整數像素時也要準，不然 720p 會認不出來
  function overlaps(start, size, count) {
    return Array.from({ length: count }, (_, i) => {
      const a = start + i * size, b = a + size, parts = [];
      for (let p = Math.floor(a); p < b; p++) parts.push([p, Math.min(b, p + 1) - Math.max(a, p)]);
      return parts;
    });
  }

  // 把一塊畫面縮成 w×h 格的灰階（取三色最小值，彩色背景會變暗、白字留著）
  function sample(img, x0, y0, cell, w, h) {
    const columns = overlaps(x0, cell, w), out = new Float32Array(w * h);
    overlaps(y0, cell, h).forEach((rows, j) => {
      columns.forEach((column, i) => {
        let sum = 0;
        for (const [y, wy] of rows) {
          for (const [x, wx] of column) {
            if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
            const p = (y * img.width + x) * 4;
            sum += wx * wy * Math.min(img.data[p], img.data[p + 1], img.data[p + 2]);
          }
        }
        out[j * w + i] = sum / (cell * cell);
      });
    });
    return out;
  }

  // -- 技能文字 -------------------------------------------------------------
  // 遊戲的字是固定的，直接跟存好的字樣（glyphs.js）比對，不需要文字辨識引擎。
  // 一格是 1080p 的 2 個像素，畫面大小不同就跟著血條寬度縮放。

  const DECOYS = ["龍捲風", "瞬移"];  // 不計時，但開頭跟別招像，要列出來才不會認錯
  const MIN_MATCH = 0.7;  // 實測正確的多在 0.9 以上，其他文字多在 0.5 以下

  function normalise(values) {
    let mean = 0;
    for (const v of values) mean += v;
    mean /= values.length;
    let norm = 0;
    const out = new Float32Array(values.length);
    for (let i = 0; i < values.length; i++) { out[i] = values[i] - mean; norm += out[i] * out[i]; }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < out.length; i++) out[i] /= norm;
    return out;
  }

  // 字樣在 field 裡滑動，回傳最高的相關係數（-1..1）
  function bestMatch(field, fw, fh, tpl, tw, th) {
    let best = -1;
    for (let oy = 0; oy + th <= fh; oy++) {
      for (let ox = 0; ox + tw <= fw; ox++) {
        let sum = 0, square = 0, cross = 0;
        for (let j = 0; j < th; j++) {
          let p = (oy + j) * fw + ox, q = j * tw;
          for (let i = 0; i < tw; i++, p++, q++) {
            const v = field[p];
            sum += v; square += v * v; cross += v * tpl[q];
          }
        }
        const variance = square - sum * sum / (tw * th);
        if (variance > tw * th * 9) best = Math.max(best, cross / Math.sqrt(variance));
      }
    }
    return best;
  }

  // 減掉附近的平均亮度，只留筆畫。訊息列有一道斜的反光，不濾掉的話每則訊息都很像
  function strokes(field, w, h) {
    const out = new Float32Array(field.length), reach = 4;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        let sum = 0, n = 0;
        for (let k = Math.max(0, i - reach); k <= Math.min(w - 1, i + reach); k++) { sum += field[j * w + k]; n++; }
        out[j * w + i] = field[j * w + i] - sum / n;
      }
    }
    return out;
  }

  function noticeField(img, bar, dx = 0, dy = 0) {
    const [bx0, , bx1] = toPixels(bar, img), by0 = barTop(img, bar);
    const cell = (bx1 - bx0) / 1156 * 2, w = 117, h = 19;
    const x0 = bx0 + (57.5 + dx) * cell, y0 = by0 + (13 + dy) * cell;  // 字從血條左緣算起 123 像素
    return { data: strokes(sample(img, x0, y0, cell, w, h), w, h), w, h };
  }

  function chatField(img, bar, dx = 0, dy = 0) {
    const [bx0, , bx1] = toPixels(bar, img);
    const cell = (bx1 - bx0) / 1156 * 2, w = 130, h = Math.floor(img.height * 0.135 / cell);
    const y0 = img.height * 0.845 + dy * cell;  // 訊息列兩行都要看，別的聊天會把技能訊息頂上去
    // 超寬視窗帶標題列時，裁出來的圖比遊戲的 16:9 寬，用血條寬度推回左緣。只差兩三格是量測誤差，不動
    const margin = Math.round((img.width - (bx1 - bx0) * 1920 / 1156) / 2 / cell), left = margin > 3 ? margin * cell : 0;
    return { data: strokes(sample(img, left + dx * cell, y0, cell, w, h), w, h), w, h };
  }

  // glyphs: [{name, where: "notice"|"chat", w, h, data}]，data 要先用 prepare 處理過
  const prepare = (glyphs) => glyphs.map((g) => ({ ...g, data: normalise(g.data) }));

  function match(field, glyphs) {
    let best = null;
    for (const g of glyphs) {
      const score = bestMatch(field.data, field.w, field.h, g.data, g.w, g.h);
      if (!best || score > best.score) best = { name: g.name, score };
    }
    return best;
  }

  // 這一格畫面看得到哪些招式的文字
  function readSkills(img, bar, glyphs) {
    const found = new Set();
    // 血條差一個像素，格子就會錯開半格，分數掉兩成。有點像但不夠像時才多試半格，省時間
    const look = (where, field) => {
      const wanted = glyphs.filter((g) => g.where === where);
      let hit = match(field(img, bar), wanted);
      for (const [dx, dy] of [[0.5, 0], [0, 0.5], [0.5, 0.5]]) {
        if (hit.score >= MIN_MATCH || hit.score < MIN_MATCH / 2) break;
        const shifted = match(field(img, bar, dx, dy), wanted);
        if (shifted.score > hit.score) hit = shifted;
      }
      if (hit.score >= MIN_MATCH && !DECOYS.includes(hit.name)) found.add(hit.name);
    };
    if (isQueen(img, bar) && isFresh(img, bar)) look("notice", noticeField);
    look("chat", chatField);
    return [...found];
  }

  // -- 頭上的盾牌圖示 --------------------------------------------------------
  // 杜納斯反盾時頭上會亮紫色盾牌，位置跟著他走，所以整個畫面都要找。
  // 13×15 格的 RGB，一格是 1080p 的 3 個像素，由三場實戰影片平均而成
  const SHIELD = { w: 13, h: 15, data: normalise(Uint8Array.from(atob("roVclnFOgltIf15okXeWuafNuanQppG1kXaQmn1/mntikXJQj3FKfmFLbldbYEtncF+OtanXx7voopPJgm+oopDAfmuMc2BvblxYeGNNV0ddXE98b2SXpJvGv7nbvrPbloa8XEuCsqbNj4WtaWGOX1R1XlBbbWWYopzNsq7RsKy9say/sKXNkoK4WEt4eXKHnpmspZ/Ekom6Y1mDsq7hvLbfg36fmpSqpp+1xbrhmYq/cGKUcmeImJGom5O1mI3Bj4W7wr3vq6LYfnOtcmeYmY65n5HCkIC6d2akZlaRoJTHsqXdkoXFj4K+raXeZlqic2axo5bVeGqjlIS9nYvIcmCjbVyjjH3Falypc2W1bV+mi4S6TkR/PDFra1+YW06FcWOXj3+2VUZ/YFKPSz1+PTFwVkqNWk6UZ2KGbWiAXlhwgXmZe3KRfXOQeG6MeG+Mhn2ccmqKUktmYFp4bmeUfXqPoJ2jj4ySu7e+oJyjqqWrqqWqm5ecn5yhq6ivf32ClZObjYmgpaG6pKKmkZCR2tnaubi5q6qqsrGxn56ftbS0r66vioqLoaCooJu0npXBj4+ZlJOUvb29sbGxra2ts7OzpKSloKCgj4+PlZWXi4eZkoiuhHKrnpi0mJafl5iYg4SDs7S0s7SznJ2dUVJRj4+QkY+YnJKzemeVaE6IinqtoZm6kI6XiYmJt7e3sbKxlJWUVVVXgn+LoJi0hG+id12JaEl1alCJi3ezqqHJoZ6wubm7sbKympqemJOmppjFhG+jfF+Pe117"), (c) => c.charCodeAt(0))) };
  const MIN_SHIELD = 0.62;  // 三場影片：沒有盾牌時多在 0.5 以下，有盾牌多在 0.65 以上

  // 畫面上有沒有盾牌。bar 是血條位置，用來換算大小
  function hasShield(img, bar) {
    const cell = bar.w * img.width / 1156 * 3, { w: tw, h: th, data: tpl } = SHIELD;
    const w = Math.floor(img.width / cell), h = Math.floor(img.height / cell);
    const small = new Float32Array(w * h * 3), hits = new Uint16Array(w * h);
    for (let y = 0; y < img.height; y++) {
      const row = Math.floor(y / cell) * w;
      if (row >= w * h) break;
      for (let x = 0, p = y * img.width * 4; x < img.width; x++, p += 4) {
        const i = Math.floor(x / cell);
        if (i >= w) break;
        for (let c = 0; c < 3; c++) small[(row + i) * 3 + c] += img.data[p + c];
        hits[row + i]++;
      }
    }
    const violet = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      for (let c = 0; c < 3; c++) small[i * 3 + c] /= hits[i];
      violet[i] = small[i * 3 + 2] - small[i * 3 + 1] > 25 && small[i * 3 + 2] > small[i * 3] ? 1 : 0;
    }
    for (let y = 0; y + th <= h; y++) for (let x = 0; x + tw <= w; x++) {
      // 盾牌上半是紫的。先看中間那一排夠不夠紫，省掉九成以上的比對
      let near = 0;
      for (let i = 0; i < tw; i++) near += violet[(y + 6) * w + x + i];
      if (near < tw * 0.6) continue;
      let sum = 0, square = 0, cross = 0;
      for (let j = 0, q = 0; j < th; j++) {
        for (let p = ((y + j) * w + x) * 3, end = p + tw * 3; p < end; p++, q++) {
          const v = small[p];
          sum += v; square += v * v; cross += v * tpl[q];
        }
      }
      const variance = square - sum * sum / tpl.length;
      if (variance > tpl.length * 60 && cross / Math.sqrt(variance) >= MIN_SHIELD) return true;
    }
    return false;
  }

  const api = { USUAL, hasShield, readAny, findBar, steady, readBar, isQueen, guardName, isFresh, readSkills, noticeField, chatField, match, normalise, prepare };
  if (typeof module !== "undefined") module.exports = api;
  else root.BossVision = api;
})(typeof self !== "undefined" ? self : this);
