"use client";

import Link from "next/link";
import { cast, faceIndex, portraitUrl, type Face } from "@/game/portraits";
import type { RecordCard } from "@/lib/record";

export function Portrait({player}: {player: Face}) {
  return <img className="portrait" alt="" src={portraitUrl(player)} />;
}
/** Your own character, shown after you sit down: the bust in its gold orbit, and its name. */
export function CharacterPreview({player, label="Your character"}: {player: Face & {name?: string}; label?: string}) {
  const i = faceIndex(player.portrait);
  return <div className="me-card">
    <div><div className="eyebrow">{label}</div><strong>{player.bot ? "Bot" : cast[i]}</strong></div>
    <img alt="" src={portraitUrl(player)}/>
  </div>;
}

/** One seat at the table: the character's face, with the player's full name under it. */
export function PlayerTile({player, me, dead, children}: {player: Face & {name: string}; me?: boolean; dead?: boolean; children?: React.ReactNode}) {
  return <div className={`seat-tile ${me ? "is-me" : ""} ${dead ? "is-dead" : ""}`}>
    <span className="seat-face"><img alt="" src={portraitUrl(player)}/></span>
    <span className="seat-name">{player.name}</span>
    {children}
  </div>;
}

/** Decorative: a few faces peeking over a ledge, the same picture as the voice strip. */
export function CastRow({from=2, count=5}: {from?: number; count?: number}) {
  return <div className="cast-row" aria-hidden="true">
    {Array.from({length: count}, (_, k) => <img key={k} alt="" src={portraitUrl({portrait: (from + k) % cast.length})}/>)}
  </div>;
}

export function SignIn({action,guest,host=false}: {action:React.ReactNode; guest:string; host?:boolean}) {
  return <main className="night-login">
    <section className="login-art" aria-hidden="true">
      <div className="orbit"/><img src={portraitUrl({portrait:0})} alt="" /><img src={portraitUrl({portrait:1})} alt=""/>
      <div className="credit">01 &nbsp; / &nbsp; DEV &nbsp; ✦ &nbsp; MIRA &nbsp; / &nbsp; 02</div>
    </section>
    <section className="login-copy">
      <Link className="wordmark" href="/">Mafia Online</Link>
      <div><div className="eyebrow">✦ &nbsp; Player access</div>
      <h1>{host ? "Host a game" : "Take a seat"}</h1>
      <p>{host ? "Sign in to open a room and invite your friends." : "Sign in to keep your character and track your wins across games."}</p>
      {action}
      <Link className="guest-link" href={guest}>{host ? "Join a game as a guest" : "Continue as guest"} &nbsp; →</Link>
      </div>
      <small>Guests can play without an account.</small>
    </section>
  </main>
}

export function Picker({value,onChange}: {value:number; onChange:(i:number)=>void}) {
  return <section className="cast" aria-label="Choose your character">
    <div className="cast-banner">
      <div><div className="eyebrow">Character &nbsp; / &nbsp; {String(value+1).padStart(2,"0")}</div>
      <strong aria-live="polite">{cast[value]}</strong></div>
      <img key={value} alt="" src={portraitUrl({portrait:value})}/>
    </div>
    <div className="cast-grid">{cast.map((name,i)=>
      <button key={name} type="button" aria-label={name} title={name} aria-pressed={value===i} onClick={()=>onChange(i)}>
        <img alt="" src={portraitUrl({portrait:i})}/>{value===i && <b>✓</b>}
      </button>)}</div>
  </section>
}

export function Stats({record}: {record:RecordCard}) {
  const total = record.wins + record.losses;
  return <section className="ledger" aria-label="Match record">
    <div className="eyebrow">✦ &nbsp; Match record</div>
    <div className="totals">{[total,record.wins,record.losses,total ? Math.round(record.wins/total*100)+"%" : "—"].map((x,i)=>
      <div key={i}><strong>{x}</strong>{["Played","Won","Lost","Win rate"][i]}</div>)}</div>
    {record.recent.length ? <div className="recent">Last games {record.recent.slice(0,6).reverse().map((r,i)=>
      <span key={i} title={r[0]==="W"?"Win":"Loss"}>{r[0]}</span>)}</div> : <small>Finish your first game to see your results here.</small>}
  </section>
}
