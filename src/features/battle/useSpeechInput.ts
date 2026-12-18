"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/*
 * Web Speech API（音声認識）を使った音声入力。
 * TypeScript の DOM 型に SpeechRecognition 本体が無いため、使う分だけ型を定義する。
 * Chrome / Edge / Safari は対応、Firefox は非対応（その場合はマイクボタンを出さない）。
 */

interface RecognitionResultEvent {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface RecognitionErrorEvent {
  error: string;
}

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => Recognition;

function getRecognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noopSubscribe = () => () => {};

const ERROR_MESSAGES: Record<string, string> = {
  "not-allowed": "マイクの使用が許可されていません。ブラウザの設定で許可してください。",
  "service-not-allowed": "このブラウザでは音声入力を使えません。",
  "audio-capture": "マイクが見つかりません。",
  "no-speech": "声が聞き取れませんでした。もう一度どうぞ！",
  network: "音声認識サービスに接続できませんでした。",
};

interface SpeechInput {
  /** このブラウザで音声入力が使えるか（サーバー描画時は false） */
  supported: boolean;
  listening: boolean;
  error: string | null;
  /** 聞き取りを開始する。onText には途中経過も含めて、認識中の文字列全体が届く */
  start: (onText: (text: string) => void) => void;
  stop: () => void;
  clearError: () => void;
}

export function useSpeechInput(lang = "ja-JP"): SpeechInput {
  const supported = useSyncExternalStore(
    noopSubscribe,
    () => getRecognitionConstructor() !== null,
    () => false,
  );
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);

  const stop = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  const start = useCallback(
    (onText: (text: string) => void) => {
      const Ctor = getRecognitionConstructor();
      if (!Ctor) return;
      recognitionRef.current?.abort();

      const recognition = new Ctor();
      recognition.lang = lang;
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        let text = "";
        for (let i = 0; i < event.results.length; i++) {
          text += event.results[i][0].transcript;
        }
        onText(text);
      };
      recognition.onerror = (event) => {
        if (event.error === "aborted") return;
        setError(ERROR_MESSAGES[event.error] ?? "音声入力でエラーが起きました。");
      };
      recognition.onend = () => {
        if (recognitionRef.current === recognition) recognitionRef.current = null;
        setListening(false);
      };

      recognitionRef.current = recognition;
      setError(null);
      setListening(true);
      try {
        recognition.start();
      } catch {
        recognitionRef.current = null;
        setListening(false);
        setError("音声入力を開始できませんでした。");
      }
    },
    [lang],
  );

  // 画面を離れたら（Activity で隠れた場合も含む）聞き取りを止める
  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      recognitionRef.current = null;
      setListening(false);
    };
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return { supported, listening, error, start, stop, clearError };
}
