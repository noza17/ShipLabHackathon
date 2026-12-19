"use client";

import { useSyncExternalStore } from "react";
import type { CharacterTier } from "@/types/game";

/**
 * Web Audio API でその場で合成する BGM と効果音。音声ファイルは使わない。
 * ブラウザは操作前の再生を止めるので、最初のタップ／キー入力で AudioContext を起こす。
 * ミュート設定は localStorage に保存する（タブをまたいで共通）。
 */

const MUTE_KEY = "shiplab:muted";
const BGM_VOLUME = 0.05;
const SFX_VOLUME = 0.22;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let bgmBus: GainNode | null = null;
let sfxBus: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let unlockInstalled = false;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (ctx) return ctx;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx = new Ctor();
  master = ctx.createGain();
  master.gain.value = isMuted() ? 0 : 1;
  master.connect(ctx.destination);
  bgmBus = ctx.createGain();
  bgmBus.gain.value = BGM_VOLUME;
  bgmBus.connect(master);
  sfxBus = ctx.createGain();
  sfxBus.gain.value = SFX_VOLUME;
  sfxBus.connect(master);

  noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;

  installUnlock();
  return ctx;
}

/** 最初のユーザー操作で AudioContext を再開する */
function installUnlock() {
  if (unlockInstalled || typeof window === "undefined") return;
  unlockInstalled = true;
  const resume = () => {
    if (ctx && ctx.state !== "running") void ctx.resume();
  };
  window.addEventListener("pointerdown", resume, { capture: true });
  window.addEventListener("keydown", resume, { capture: true });
}

/** 使う直前に呼ぶ。止まっていれば再開を試みる（操作済みのタブなら成功する） */
function ready(): AudioContext | null {
  const c = getCtx();
  if (c && c.state === "suspended") void c.resume();
  return c;
}

/* ---------------- ミュート ---------------- */

const muteListeners = new Set<() => void>();

function isMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean) {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // 保存できなくても、このタブ内では切り替える
  }
  const c = getCtx();
  if (c && master) {
    master.gain.cancelScheduledValues(c.currentTime);
    master.gain.setTargetAtTime(muted ? 0 : 1, c.currentTime, 0.05);
    if (!muted && c.state === "suspended") void c.resume();
  }
  for (const l of muteListeners) l();
}

export function useMuted(): boolean {
  return useSyncExternalStore(
    (l) => {
      muteListeners.add(l);
      return () => muteListeners.delete(l);
    },
    isMuted,
    () => false,
  );
}

/* ---------------- 音の部品 ---------------- */

interface ToneOptions {
  type?: OscillatorType;
  freq: number;
  /** 終わりの周波数（ピッチを滑らせる） */
  to?: number;
  start?: number;
  dur: number;
  vol?: number;
  bus?: GainNode | null;
  attack?: number;
}

function tone({ type = "square", freq, to, start = 0, dur, vol = 1, bus, attack = 0.005 }: ToneOptions) {
  const c = ctx;
  const out = bus ?? sfxBus;
  if (!c || !out) return;
  const t0 = c.currentTime + start;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(out);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

interface NoiseOptions {
  start?: number;
  dur: number;
  vol?: number;
  /** バンドパスの中心周波数（終わりの値へ滑らせる） */
  from?: number;
  to?: number;
  q?: number;
  bus?: GainNode | null;
}

function noise({ start = 0, dur, vol = 1, from = 1200, to, q = 0.8, bus }: NoiseOptions) {
  const c = ctx;
  const out = bus ?? sfxBus;
  if (!c || !out || !noiseBuffer) return;
  const t0 = c.currentTime + start;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = q;
  filter.frequency.setValueAtTime(from, t0);
  if (to !== undefined) filter.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
  const gain = c.createGain();
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(out);
  src.start(t0, Math.random() * 0.5);
  src.stop(t0 + dur + 0.02);
}

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

/* ---------------- 効果音 ---------------- */

export const sfx = {
  /** 技名を叫ぶ（攻撃開始） */
  whoosh() {
    if (!ready()) return;
    noise({ dur: 0.35, vol: 0.9, from: 400, to: 3500, q: 1.2 });
    tone({ type: "triangle", freq: 300, to: 900, dur: 0.25, vol: 0.4 });
  },
  /** 審査メーターが出る */
  judge() {
    if (!ready()) return;
    [72, 76, 79].forEach((n, i) => tone({ type: "square", freq: midi(n), start: i * 0.06, dur: 0.08, vol: 0.25 }));
  },
  /** 通常ヒット。damage が大きいほど低く重い音にする */
  hit(damage: number) {
    if (!ready()) return;
    const heavy = Math.min(1, damage / 3000);
    noise({ dur: 0.18 + heavy * 0.2, vol: 1, from: 2500 - heavy * 1500, to: 200, q: 0.6 });
    tone({ type: "square", freq: 180 - heavy * 80, to: 40, dur: 0.2 + heavy * 0.2, vol: 0.7 });
  },
  /** 3000 以上の大ダメージ。爆発＋重低音＋上昇音 */
  bigHit() {
    if (!ready()) return;
    noise({ dur: 1.2, vol: 1, from: 3000, to: 60, q: 0.4 });
    tone({ type: "sawtooth", freq: 120, to: 30, dur: 0.9, vol: 0.9 });
    tone({ type: "square", freq: 60, to: 25, dur: 1.0, vol: 0.8, attack: 0.01 });
    [60, 64, 67, 72, 76, 79, 84].forEach((n, i) =>
      tone({ type: "square", freq: midi(n), start: 0.25 + i * 0.05, dur: 0.12, vol: 0.3 }),
    );
  },
  /** コンプラ違反（ブブー） */
  buzzer() {
    if (!ready()) return;
    tone({ type: "sawtooth", freq: 140, dur: 0.22, vol: 0.6 });
    tone({ type: "sawtooth", freq: 140, start: 0.28, dur: 0.45, vol: 0.6 });
  },
  /** 時間切れ */
  timeUp() {
    if (!ready()) return;
    [76, 72, 67, 60].forEach((n, i) => tone({ type: "square", freq: midi(n), start: i * 0.12, dur: 0.16, vol: 0.4 }));
  },
  /** 残り 5 秒からの秒読み。last は残り 1 秒 */
  tick(last: boolean) {
    if (!ready()) return;
    tone({ type: "square", freq: last ? 1760 : 1320, dur: last ? 0.3 : 0.09, vol: 0.45 });
  },
  /** ガチャのドラムロール（溜め）。秒数ぶん鳴らす */
  drumroll(seconds: number) {
    if (!ready()) return;
    const step = 0.055;
    const n = Math.floor(seconds / step);
    for (let i = 0; i < n; i += 1) {
      noise({ start: i * step, dur: 0.05, vol: 0.25 + (i / n) * 0.5, from: 1800, q: 1.5 });
    }
  },
  /** キャラ登場。レア度が高いほど豪華なファンファーレ */
  reveal(tier: CharacterTier) {
    if (!ready()) return;
    const rank = TIER_RANK[tier];
    noise({ dur: 0.4 + rank * 0.2, vol: 0.8, from: 5000, to: 300, q: 0.3 });
    const phrases: number[][] = [
      [72, 76, 79],
      [72, 76, 79, 84],
      [67, 72, 76, 79, 84, 88],
      [60, 64, 67, 72, 76, 79, 84, 88, 91, 96],
    ];
    const notes = phrases[rank];
    notes.forEach((n, i) => {
      tone({ type: "square", freq: midi(n), start: i * 0.07, dur: 0.14, vol: 0.35 });
      if (rank >= 2) tone({ type: "triangle", freq: midi(n - 12), start: i * 0.07, dur: 0.2, vol: 0.35 });
    });
    const end = notes.length * 0.07;
    if (rank >= 1) {
      const chord = rank === 3 ? [72, 76, 79, 84, 88] : [72, 76, 79];
      chord.forEach((n) => tone({ type: "square", freq: midi(n), start: end, dur: 0.6 + rank * 0.3, vol: 0.22 }));
    }
    if (rank === 3) {
      // キラキラ
      for (let i = 0; i < 14; i += 1) {
        tone({ type: "triangle", freq: midi(96 + ((i * 5) % 12)), start: end + 0.1 + i * 0.06, dur: 0.1, vol: 0.18 });
      }
    }
  },
  /** 勝利／敗北のジングル */
  result(win: boolean) {
    if (!ready()) return;
    const notes = win ? [72, 72, 72, 76, 79, 84] : [67, 66, 65, 64];
    const step = win ? 0.12 : 0.28;
    notes.forEach((n, i) =>
      tone({ type: "square", freq: midi(n), start: i * step, dur: i === notes.length - 1 ? 0.8 : step * 0.9, vol: 0.35 }),
    );
  },
};

export const TIER_RANK: Record<CharacterTier, 0 | 1 | 2 | 3> = {
  コモン: 0,
  レア: 1,
  エピック: 2,
  レジェンダリー: 3,
};

/* ---------------- BGM ---------------- */

interface Song {
  tempo: number;
  /** 小節ごとのベースのルート音（16 ステップ = 1 小節） */
  bass: number[];
  /** 16 ステップ × 小節数のメロディ。null は休符 */
  lead: (number | null)[];
  /** battle: 4 つ打ち＋スネア＋16 分ハイハット / light: 軽めのリズム */
  drums: "battle" | "light";
}

export type BgmSong = "battle" | "lobby";

const SONGS: Record<BgmSong, Song> = {
  // バトル: 4 小節ループ（Am - F - C - G）
  battle: {
    tempo: 150,
    bass: [45, 41, 48, 43],
    lead: [
      69, null, 72, 76, null, 74, 72, null, 69, null, 72, 74, 76, null, 79, null,
      77, null, 76, 72, null, 69, 72, null, 77, null, 76, 74, 72, null, 69, null,
      72, null, 76, 79, null, 76, 79, null, 84, null, 83, 81, 79, null, 76, null,
      74, null, 79, 83, null, 81, 79, null, 77, 76, 74, null, 71, null, 74, null,
    ],
    drums: "battle",
  },
  // ホーム: 明るめの 4 小節ループ（C - Am - F - G）。待ち時間に聞き流せるテンポ
  lobby: {
    tempo: 128,
    bass: [48, 45, 41, 43],
    lead: [
      72, null, 76, null, 79, null, 76, null, 84, null, 79, null, 76, null, 74, null,
      72, null, 76, null, 81, null, 79, null, 76, null, 72, null, 69, null, null, null,
      69, null, 72, null, 77, null, 76, null, 74, null, 72, null, 77, null, 81, null,
      79, null, 77, null, 76, null, 74, null, 71, null, 74, null, 79, null, null, null,
    ],
    drums: "light",
  },
};

let bgmTimer: ReturnType<typeof setInterval> | null = null;
let bgmSong: BgmSong | null = null;
let bgmStep = 0;
let bgmNextTime = 0;
let bgmTempo = SONGS.battle.tempo;

function scheduleBgmStep(song: Song, step: number, time: number) {
  const c = ctx;
  if (!c || !bgmBus) return;
  const offset = time - c.currentTime;
  const bar = Math.floor(step / 16) % song.bass.length;
  const s = step % 16;
  const sixteenth = 60 / bgmTempo / 4;
  // ベース（8 分でオクターブ跳躍）
  if (s % 2 === 0) {
    const n = song.bass[bar] + (s % 4 === 2 ? 12 : 0);
    tone({ type: "triangle", freq: midi(n), start: offset, dur: sixteenth * 1.8, vol: 0.9, bus: bgmBus });
  }
  // メロディ
  const lead = song.lead[step % song.lead.length];
  if (lead !== null) tone({ type: "square", freq: midi(lead), start: offset, dur: sixteenth * 1.6, vol: 0.35, bus: bgmBus });
  // ドラム
  if (song.drums === "battle") {
    if (s % 4 === 0) tone({ type: "sine", freq: 150, to: 40, start: offset, dur: 0.15, vol: 1, bus: bgmBus });
    if (s % 8 === 4) noise({ start: offset, dur: 0.12, vol: 0.6, from: 1800, q: 0.7, bus: bgmBus });
    if (s % 2 === 1) noise({ start: offset, dur: 0.03, vol: 0.3, from: 8000, q: 1, bus: bgmBus });
  } else {
    if (s % 8 === 0) tone({ type: "sine", freq: 140, to: 45, start: offset, dur: 0.14, vol: 0.8, bus: bgmBus });
    if (s % 8 === 4) noise({ start: offset, dur: 0.08, vol: 0.3, from: 2200, q: 0.8, bus: bgmBus });
    if (s % 4 === 2) noise({ start: offset, dur: 0.03, vol: 0.2, from: 9000, q: 1, bus: bgmBus });
  }
}

/**
 * BGM を流す。別の曲が流れていれば切り替える。
 * 操作前は AudioContext が止まっているので、最初のタップ／キー入力で鳴り始める。
 */
export function startBgm(song: BgmSong = "battle") {
  const c = ready();
  if (!c) return;
  if (bgmTimer && bgmSong === song) return;
  if (bgmTimer) clearInterval(bgmTimer);
  bgmSong = song;
  bgmTempo = SONGS[song].tempo;
  bgmStep = 0;
  bgmNextTime = c.currentTime + 0.1;
  bgmTimer = setInterval(() => {
    if (!ctx || ctx.state !== "running") {
      if (ctx) bgmNextTime = ctx.currentTime + 0.1;
      return;
    }
    while (bgmNextTime < ctx.currentTime + 0.15) {
      scheduleBgmStep(SONGS[song], bgmStep, bgmNextTime);
      bgmNextTime += 60 / bgmTempo / 4;
      bgmStep += 1;
    }
  }, 30);
}

/**
 * BGM を止める。song を渡すと、その曲が流れているときだけ止める
 * （画面の切り替えで次の画面の BGM が先に始まっていても止めないため）。
 */
export function stopBgm(song?: BgmSong) {
  if (song && bgmSong !== song) return;
  if (bgmTimer) clearInterval(bgmTimer);
  bgmTimer = null;
  bgmSong = null;
}

/** 残り時間が少ないときにテンポを上げる（バトル曲用） */
export function setBgmTempo(bpm: number) {
  if (bgmSong === "battle" || bgmSong === null) bgmTempo = bpm;
}
