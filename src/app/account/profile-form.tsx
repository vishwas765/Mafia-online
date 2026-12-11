"use client";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function ProfileForm({ userId, initialName, avatarUrl }: { userId: string; initialName: string; avatarUrl: string | null }) {
  const [name, setName] = useState(initialName);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [err, setErr] = useState("");
  const clean = name.replace(/\s+/g, " ").trim();

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus("saving");
    // RLS only lets a person update their own row
    const { error } = await createClient().from("profiles").update({ display_name: clean }).eq("id", userId);
    if (error) {
      setErr(error.message);
      setStatus("error");
    } else setStatus("saved");
  };

  return (
    <form onSubmit={save} className="mt-10 flex flex-col gap-5">
      <div className="flex items-center gap-4">
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatarUrl} alt="" width={64} height={64} className="size-16 rounded-full bg-noir-2" referrerPolicy="no-referrer" />
        ) : (
          <span aria-hidden="true" className="grid size-16 place-items-center rounded-full bg-noir-2 text-[1.6rem] font-semibold text-gold">
            {clean.slice(0, 1).toUpperCase() || "?"}
          </span>
        )}
        <p className="text-[0.95rem] text-ivory-dim">Your picture comes from your Google account.</p>
      </div>
      <div>
        <label htmlFor="display-name" className="mb-2 block font-semibold">
          Host name
        </label>
        <input
          id="display-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setStatus("idle");
          }}
          maxLength={32}
          required
          aria-describedby="name-help"
          className="h-14 w-full rounded-2xl bg-noir-2 px-5 text-[1.15rem] text-ivory outline-none focus-visible:ring-2 focus-visible:ring-gold"
        />
        <p id="name-help" className="mt-2 text-[0.95rem] text-ivory-dim">
          Shown on the big screen as &ldquo;Hosted by&rdquo;. 1 to 32 characters.
        </p>
      </div>
      <button className="btn btn-gold self-start" disabled={!clean || status === "saving"}>
        {status === "saving" ? "Saving" : "Save"}
      </button>
      <p role="status" className="min-h-[1.5rem] text-[0.95rem]">
        {status === "saved" ? "Saved." : status === "error" ? <span className="text-danger">{err}</span> : ""}
      </p>
    </form>
  );
}
