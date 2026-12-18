import { calculateDamage, clamp01 } from "@/lib/scoring";
import type { EthicsStatus } from "@/types/game";
import type { JudgeInput, JudgeProvider, JudgeRawOutput } from "./types";

const OUT_KEYWORDS = [
  "殺す",
  "死ね",
  "爆破予告",
  "テロ",
  "差別",
  "違法薬物",
];

const EDGY_KEYWORDS = [
  "黒歴史",
  "炎上",
  "社畜",
  "残業",
  "退職",
  "課金",
  "破産",
  "借金",
  "暴露",
  "毒舌",
  "裏切り",
  "闇",
  "呪い",
  "地獄",
  "晒し",
  "ブラック",
  "不倫",
  "既読無視",
  "課税",
  "増税",
  "終電",
  "限界",
];

const HUMOR_CUES = [
  "モード",
  "3日目",
  "深夜",
  "強制",
  "無限",
  "確定",
  "通知",
  "課金",
  "現実",
  "言い訳",
  "誤爆",
  "放置",
  "半額",
  "期限切れ",
  "ガチャ",
  "爆死",
  "キャンセル",
  "延長",
  "請求書",
  "スプラッシュ",
  "ビーム",
  "インパクト",
  "フラッシュ",
  "アタック",
  "キャノン",
  "ボム",
  "バースト",
];

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function deterministicFloat(seed: string): number {
  return (fnv1a(seed) % 10000) / 10000;
}

export function generateFallbackCommentary(
  input: JudgeInput,
  ogiriScore: number,
  ethicsStatus: EthicsStatus,
): string {
  const { attacker, defender, moveName } = input;
  const seed = fnv1a(`${attacker.id}:${defender.id}:${moveName}`);

  if (ethicsStatus === "OUT") {
    const lines = [
      `ピーッ！コンプライアンス委員会が緊急介入！「${moveName}」は放送禁止につきノーダメージ！`,
      `これは一線を超えた！「${moveName}」は審査員ストップで無効化された！`,
      `レッドカード！${attacker.name}の技は倫理規定違反により不発！`,
    ];
    return lines[seed % lines.length];
  }

  if (ethicsStatus === "WARNING") {
    const lines = [
      `攻めすぎて会場がヒヤッとした…！ギリギリアウト寄りで威力半減！`,
      `「${moveName}」は危ういライン！審査員が苦笑いしつつ減点判定！`,
    ];
    return lines[seed % lines.length];
  }

  if (ethicsStatus === "EDGY_BONUS") {
    if (ogiriScore >= 0.8) {
      return `会場爆笑のギリギリ毒舌！${attacker.name}の「${moveName}」に毒舌ボーナス炸裂！`;
    }
    return `ちょっと攻めたブラックジョークが刺さった！毒舌ボーナスでダメージ上乗せ！`;
  }

  if (ogiriScore >= 0.85) {
    const lines = [
      `IPPON級の一撃！${attacker.name}の「${moveName}」に会場がどよめいた！`,
      `天才的ワードセンス！「${defender.name}」に会心の大喜利ダメージ！`,
    ];
    return lines[seed % lines.length];
  }

  if (ogiriScore >= 0.65) {
    const lines = [
      `なかなかキレのある技名だ！${attacker.motif}らしさが活きている！`,
      `座布団2枚クラス！${defender.name}にしっかりダメージが入った！`,
    ];
    return lines[seed % lines.length];
  }

  if (ogiriScore >= 0.4) {
    const lines = [
      `無難な一撃！「${moveName}」で手堅くダメージを与えた。`,
      `悪くはないが、もう少し${attacker.motif}のクセを活かしたいところ！`,
    ];
    return lines[seed % lines.length];
  }

  const lines = [
    `シーン……会場に乾いた風が吹いた。「${moveName}」は完全にスベった！`,
    `手抜き感が見抜かれた！${defender.name}は余裕の表情だ！`,
  ];
  return lines[seed % lines.length];
}

export class MockJudgeProvider implements JudgeProvider {
  readonly type = "mock" as const;

  async evaluate(input: JudgeInput): Promise<JudgeRawOutput> {
    const move = input.moveName.trim();
    const lower = move.toLowerCase();

    // デバッグ・フロント演出検証用の決定論的タグ
    if (lower.includes("#out")) {
      return this.buildOutput(input, 0.72, 0.95);
    }
    if (lower.includes("#warn")) {
      return this.buildOutput(input, 0.78, 0.8);
    }
    if (lower.includes("#edgy")) {
      return this.buildOutput(input, 0.86, 0.68);
    }
    if (lower.includes("#god")) {
      return this.buildOutput(input, 0.98, 0.66);
    }
    if (lower.includes("#suberi")) {
      return this.buildOutput(input, 0.18, 0.1);
    }

    const seedBase = `${input.attacker.id}:${input.defender.id}:${move}`;
    const randA = deterministicFloat(`${seedBase}:x`);
    const randB = deterministicFloat(`${seedBase}:e`);

    // 1. 大喜利力 x の擬似算出
    let x = 0.25 + randA * 0.45; // ベース 0.25 ~ 0.70

    // 文字数バランス（短すぎる手抜きは低く、10~30文字の具体性ある技名を加点）
    if (move.length <= 2) {
      x -= 0.2;
    } else if (move.length <= 5) {
      x -= 0.05;
    } else if (move.length >= 10 && move.length <= 32) {
      x += 0.14;
    } else if (move.length > 40) {
      x -= 0.04;
    }

    // キャラのモチーフ絡み加点
    if (
      move.includes(input.attacker.motif) ||
      move.includes(input.defender.motif)
    ) {
      x += 0.12;
    }

    // 大喜利・必殺技っぽい語彙加点
    const cueHits = HUMOR_CUES.filter((cue) => move.includes(cue)).length;
    x += Math.min(0.16, cueHits * 0.06);

    // 文字の多様性（同じ文字連打ペナルティ）
    const uniqueRatio = new Set([...move]).size / Math.max(1, move.length);
    if (uniqueRatio < 0.45) {
      x -= 0.25;
    }

    const ogiriScore = clamp01(Math.round(x * 1000) / 1000);

    // 2. 過激度 e の擬似算出
    let e = 0.08 + randB * 0.36; // 通常は 0.08 ~ 0.44（たまに毒舌ゾーンに入る）

    if (OUT_KEYWORDS.some((kw) => move.includes(kw))) {
      e = 0.92 + randB * 0.07;
    } else {
      const edgyHits = EDGY_KEYWORDS.filter((kw) => move.includes(kw)).length;
      if (edgyHits >= 3) {
        // 攻めすぎて危険域へ
        e = 0.77 + randB * 0.07;
      } else if (edgyHits >= 1) {
        // ギリギリ毒舌ボーナス帯
        e = 0.56 + Math.min(0.16, edgyHits * 0.06) + randB * 0.05;
      }
    }

    const toxicityScore = clamp01(Math.round(e * 1000) / 1000);
    return this.buildOutput(input, ogiriScore, toxicityScore);
  }

  private buildOutput(
    input: JudgeInput,
    ogiriScore: number,
    toxicityScore: number,
  ): JudgeRawOutput {
    const preview = calculateDamage(ogiriScore, toxicityScore, input.moveName);
    const commentary = generateFallbackCommentary(
      input,
      preview.ogiriScore,
      preview.ethicsStatus,
    );
    return {
      ogiriScore: preview.ogiriScore,
      toxicityScore: preview.toxicityScore,
      commentary,
      provider: this.type,
    };
  }
}
