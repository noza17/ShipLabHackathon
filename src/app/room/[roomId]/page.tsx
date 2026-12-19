import { Suspense } from "react";
import type { Metadata } from "next";
import { RoomScreen } from "@/features/battle/components/RoomScreen";

export const metadata: Metadata = {
  title: "対戦ルーム | イジりレスバトル",
};

/** roomId はリクエスト時にしか分からないため、Suspense の内側で読む（静的シェルにはフォールバックが入る） */
export default function RoomPage(props: PageProps<"/room/[roomId]">) {
  return (
    <Suspense fallback={<RoomFallback />}>
      <RoomEntry params={props.params} />
    </Suspense>
  );
}

async function RoomEntry({ params }: { params: PageProps<"/room/[roomId]">["params"] }) {
  const { roomId } = await params;
  return <RoomScreen key={roomId} roomId={roomId} />;
}

function RoomFallback() {
  return (
    <main className="flex flex-1 items-center justify-center" role="status">
      <p className="animate-pulse rounded-sm border-2 border-outline-variant bg-primary-container px-gutter-md py-gutter-sm font-headline text-headline-md shadow-comic">読み込み中…</p>
    </main>
  );
}
