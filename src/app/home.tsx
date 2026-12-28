"use client";
import { AccountLink } from "@/components/player-account";
/**
 * The website's front page. Hero: the asteroid belt planet from 21st (@kedhareswer), in ivory on noir.
 * The title can be shattered by throwing a rock at it (drag a rock out of the belt and fling it).
 * Below it, the animated-video-on-scroll component from 21st (@youcefbnm): a real recording of a
 * game opens from a rounded pill to a full panel as you scroll.
 */
import { useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import AsteroidBeltPlanet from "@/components/ui/asteroid-belt-planet";
import {
  ContainerAnimated,
  ContainerInset,
  ContainerScroll,
  ContainerSticky,
  HeroButton,
  HeroVideo,
} from "@/components/ui/animated-video-on-scroll";

// The planet sits up and to the right, clear of the title at the bottom left; on phones it sits on top.
const PLANET_WIDE = {
  ink: "#efe7d8",
  background: "#0e0d0c",
  center: [0.7, 0.36] as [number, number],
  size: 0.78,
  stipple: "dither" as const,
  levels: 4,
};
const PLANET_NARROW = { ...PLANET_WIDE, center: [0.5, 0.27] as [number, number], size: 0.98 };

const STEPS = [
  { t: "Gather", d: "Open the host screen on a laptop or projector. Everyone scans the code and types a name." },
  { t: "Reveal", d: "Your phone shows your character. Press and hold to see it, let go to hide it." },
  { t: "Night", d: "The mafia choose a victim, the doctor saves someone, the detective checks someone. Every phone has a task, so nobody gives themselves away." },
  { t: "Dawn", d: "The big screen announces who died, or that the doctor got there first." },
  { t: "Day", d: "Talk it out, out loud, against the clock." },
  { t: "Vote", d: "Everyone votes on their phone. The most votes is out, and the game checks who is winning." },
];

export default function Home() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const clean = code.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
  const reduced = useReducedMotion();
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 820px), (max-aspect-ratio: 1/1)");
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  return (
    <main>
      <AccountLink />
      <AsteroidBeltPlanet height="min(100svh, 980px)" params={narrow ? PLANET_NARROW : PLANET_WIDE} aria-label="A cratered planet with a belt of asteroids circling it">
        <div className="pointer-events-none flex h-full flex-col justify-end px-[var(--gutter)] pb-[clamp(2rem,6vh,4.5rem)]">
          <h1 data-shatter className="display w-fit text-[clamp(3.2rem,8.4vw,8rem)] leading-[0.88]">
            Mafia Online
          </h1>
          <p data-shatter className="mt-5 w-fit max-w-[34ch] text-[clamp(1.1rem,1.6vw,1.4rem)] leading-[1.45]">
            The party game of lies and late-night votes. Play on phones with a voice room, or add a big screen. Nothing to install.
          </p>
          <div className="pointer-events-auto mt-8 flex flex-wrap items-center gap-4">
            <Link href="/host" className="btn btn-gold">
              Host a game
            </Link>
            <form
              className="flex items-center gap-2 rounded-full bg-noir-2 p-1.5 pl-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (clean.length === 4) router.push(`/play/${clean}`);
              }}
            >
              <label htmlFor="code" className="sr-only">
                Room code
              </label>
              <input
                id="code"
                value={clean}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Room code"
                autoCapitalize="characters"
                autoComplete="off"
                inputMode="text"
                className="tabular h-11 w-[8.5rem] bg-transparent text-[1.15rem] font-semibold tracking-[0.12em] text-ivory outline-none placeholder:tracking-normal placeholder:font-normal placeholder:text-ivory-dim"
              />
              <button className="btn btn-ivory min-h-[44px] px-5" disabled={clean.length !== 4}>
                Join
              </button>
            </form>
          </div>
        </div>
      </AsteroidBeltPlanet>

      {/* Scroll: the gameplay video opens up as you scroll */}
      <section aria-labelledby="play-title">
        <ContainerScroll className="h-[280vh]">
          <ContainerSticky className="flex flex-col items-center justify-center gap-2 bg-noir px-[var(--gutter)] py-10">
            <ContainerAnimated className="text-center">
              <h2 id="play-title" className="display text-[clamp(2.6rem,6vw,5.6rem)]">
                One screen. Every phone.
              </h2>
              <p className="mx-auto mt-4 max-w-[44ch] text-[clamp(1.05rem,1.4vw,1.25rem)] text-ivory">
                The big screen only shows what the whole room may see. Your character stays in your hand, behind a
                press and hold.
              </p>
            </ContainerAnimated>
            <ContainerInset className="w-full max-w-[1100px] py-6">
              <HeroVideo
                src="/media/gameplay.mp4"
                poster="/media/gameplay-poster.jpg"
                aria-label="A recorded game: players join on the big screen, the cards are dealt, and a phone reveals its character with the blob."
                className="w-full"
                autoPlay={!reduced}
                preload="metadata"
              />
            </ContainerInset>
            <ContainerAnimated transition={{ delay: 0.4 }} outputRange={[-120, 0]} inputRange={[0, 0.7]} className="mx-auto mt-2 w-fit">
              <HeroButton onClick={() => router.push("/host")}>Host a game</HeroButton>
            </ContainerAnimated>
          </ContainerSticky>
        </ContainerScroll>
      </section>

      {/* How a game goes */}
      <section id="how" className="px-[var(--gutter)] py-[clamp(6rem,12vw,11rem)]">
        <div className="mx-auto max-w-[1400px]">
          <h2 className="display max-w-[16ch] text-[clamp(2.6rem,5.6vw,5.4rem)]">How a game goes</h2>
          <ol className="mt-14 grid gap-x-12 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {STEPS.map((s) => (
              <li key={s.t}>
                <h3 className="display text-[clamp(1.9rem,3vw,2.6rem)] text-gold">{s.t}</h3>
                <p className="mt-3 max-w-[38ch] text-[1.1rem] leading-[1.6]">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="bg-ivory px-[var(--gutter)] py-[clamp(5rem,10vw,9rem)] text-noir">
        <div className="mx-auto flex max-w-[1400px] flex-col items-start gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="display text-[clamp(2.6rem,5.6vw,5.4rem)]">4 to 15 players</h2>
            <p className="mt-4 max-w-[48ch] text-[1.15rem]">
              The host picks 1, 2 or 3 mafia, or lets the table decide: 1 for 4 or 5 players, 2 for 6 to 8, 3 for 9 or
              more. There is always a doctor, a detective joins from 6 players, and everyone else is a villager.
            </p>
          </div>
          <Link href="/host" className="btn bg-noir text-ivory hover:bg-noir-3">
            Host a game
          </Link>
        </div>
      </section>

      <footer className="px-[var(--gutter)] pb-6 pt-16">
        <p className="mx-auto max-w-[1400px] text-[1rem] text-ivory-dim">
          A school project. Phones and the host must be on the same Wi-Fi, or use a laptop hotspot.
        </p>
        <p aria-hidden="true" className="display mx-auto mt-10 max-w-[1400px] select-none whitespace-nowrap text-[14vw] leading-[0.8] text-gold 2xl:text-[200px]">
          Mafia Online
        </p>
      </footer>
    </main>
  );
}
