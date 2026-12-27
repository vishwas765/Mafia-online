import HostApp from "@/app/host/host-app";

export const metadata = { title: "Big screen · Mafia Online" };

/** A view-only big screen for a room: the table, the timer and the story, no controls. */
export default async function ScreenPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <HostApp watchCode={code.toUpperCase()} />;
}
