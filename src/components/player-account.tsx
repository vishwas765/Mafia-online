"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { supabaseConfigured } from "@/lib/supabase/config";
import { store } from "@/lib/client";
import { faceIndex } from "@/game/portraits";
import { resultCard } from "@/lib/record";
import type { PlayerView } from "@/game/types";
import { Picker, Portrait } from "./identity";

const guestKey = "mafia:guest-face";
export function useCharacter() {
  const [chosen, choose] = useState<number | null>(null);
  const [initial, setInitial] = useState(0);
  const [signedIn, setSignedIn] = useState(false);
  const [loading,setLoading] = useState(supabaseConfigured);
  useEffect(()=>{
    if (!supabaseConfigured) return setInitial(faceIndex(Number(store.get(guestKey))));
    let active = true;
    createClient().auth.getSession().then(({data})=>{
      if (!active) return;
      const user = data.session?.user;
      setSignedIn(!!user);
      setInitial(faceIndex(user ? user.user_metadata.mafia_avatar : Number(store.get(guestKey))));
    }).catch(()=>{}).finally(()=>{if(active) setLoading(false)});
    return ()=>{active=false};
  },[]);
  return {portrait:chosen ?? initial,choose,signedIn,loading};
}

export function AccountLink({room}: {room?:string}) {
  const {portrait,signedIn,loading} = useCharacter();
  if (!supabaseConfigured || loading) return null;
  if (room) return signedIn ? <span className="text-gold">Your match record is on.</span> :
    <a className="text-gold underline" href={"/login?next=/play/"+encodeURIComponent(room)}>Sign in to save your stats</a>;
  return <a className="player-link" href={signedIn?"/account":"/login"}>
    {signedIn && <Portrait player={{portrait}}/>}{signedIn?"My profile":"Sign in"}</a>
}

export function ProfilePicker({initial}: {initial:number}) {
  const [value,choose] = useState(initial);
  const [saved,setSaved] = useState(initial);
  const [status,setStatus] = useState("");
  async function save() {
    setStatus("Saving…");
    try {
      const {error} = await createClient().auth.updateUser({data:{mafia_avatar:value}});
      if (error) throw error;
      setSaved(value);
      setStatus("Character saved");
    } catch { setStatus("Couldn’t save. Try again."); }
  }
  return <div><Picker value={value} onChange={i=>{choose(i);if(status!=="Saving…") setStatus("")}}/>
    {value!==saved && <button type="button" className="btn btn-gold mt-4" disabled={status==="Saving…"} onClick={save}>Save character</button>}
    <p role="status" className="mt-2 text-ivory-dim">{status}</p></div>
}

export function useSaveSeat(view:PlayerView|null) {
  const portrait = view?.players.find(p=>p.id===view.me.id)?.portrait;
  const id = view?.matchId;
  const winner = view?.winner;
  const role = view?.me.role;
  const [failed,setFailed] = useState(false);
  const [retry,setRetry] = useState(0);
  useEffect(()=>{
    if (portrait===undefined) return;
    async function save() {
      if (!supabaseConfigured) return store.set(guestKey,String(portrait));
      const auth = createClient().auth;
      const session = await auth.getSession();
      if (session.error) throw session.error;
      if (!session.data.session) return store.set(guestKey,String(portrait));
      const result = id && winner && role;
      const user = result ? (await auth.getUser()).data.user : session.data.session.user;
      if (!user) throw Error("Missing player");
      const data: Record<string,unknown> = {};
      if (user.user_metadata.mafia_avatar!==portrait) data.mafia_avatar=portrait;
      if (id && winner && role) {
        const profile = resultCard(user.user_metadata.mafia_record,id,(winner==="mafia")===(role==="mafia"));
        if (profile) data.mafia_record=profile;
      }
      if (Object.keys(data).length) {
        const {error} = await auth.updateUser({data});
        if (error) throw error;
      }
    }
    let active=true;
    const job = navigator.locks ? navigator.locks.request("mafia-profile",save) : save();
    job.then(()=>{if(active)setFailed(false)}).catch(()=>{if(active)setFailed(true)});
    return ()=>{active=false};
  },[portrait,id,winner,role,retry]);
  return failed ? <button className="text-gold" onClick={()=>setRetry(n=>n+1)}>Profile didn’t sync. Retry</button> : null;
}
