import React, { useEffect, useRef, useState } from "react";
import { fmtTime } from "../api";
import type { MediaAsset } from "../timeline/types";
import { Icon, useToast } from "./ui";

interface Track { id: string; name: string; mood: string; good_for: string; bpm: number; energy: number; duration: number }

/** Songs that come with RJClip: made for it, free to use, and rendered on your own computer. */
export default function BuiltinMusic({ projectId, onUse }: { projectId: string; onUse: (m: MediaAsset, beats: number[]) => void }) {
  const toast = useToast();
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [on, setOn] = useState<string | null>(null);
  const [wait, setWait] = useState<string | null>(null);      // first play: the song is still being made
  const [adding, setAdding] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    fetch("/api/music").then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => setTracks(d.tracks)).catch(() => setFailed(true));
    return () => { audio.current?.pause(); audio.current = null; };
  }, []);

  const play = async (t: Track) => {
    audio.current?.pause();
    if (on === t.id) { setOn(null); return; }
    const a = new Audio(`/api/music/${t.id}.flac`);
    audio.current = a;
    a.volume = 0.6;
    a.ontimeupdate = () => { if (audio.current === a) setAt(a.currentTime / (a.duration || t.duration)); };
    a.onended = () => { if (audio.current === a) setOn(null); };
    setAt(0); setOn(t.id); setWait(t.id);
    try { await a.play(); }
    catch (e: any) { if (audio.current === a && e?.name !== "AbortError") { setOn(null); toast(`Couldn't play “${t.name}”`, true); } }
    finally { setWait((w) => (w === t.id ? null : w)); }
  };
  const use = async (t: Track) => {
    audio.current?.pause(); setOn(null); setAdding(t.id);
    try {
      const r = await fetch(`/api/projects/${projectId}/music/use`, { method: "POST", headers: { "X-RJClip": "1", "Content-Type": "application/json" }, body: JSON.stringify({ id: t.id }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      onUse(d.media, Array.from({ length: Math.floor((t.duration * t.bpm) / 60) + 1 }, (_, i) => (i * 60) / t.bpm));
    } catch (e: any) { toast(e.message, true); } finally { setAdding(null); }
  };

  return (
    <div className="insp-section" data-testid="builtin-music">
      <h3>Music library</h3>
      <div className="muted">Songs that come with RJClip, free to use in your videos. Add puts one under the times set above.</div>
      {failed && <div className="muted">The song list couldn't be loaded.</div>}
      <div className="songs">
        {(tracks ?? []).map((t) => (
          <div key={t.id} className={"song" + (on === t.id ? " on" : "")} data-testid="builtin-song">
            <button className="song-play" aria-label={on === t.id ? `Stop ${t.name}` : `Listen to ${t.name}`} title={on === t.id ? "Stop" : "Listen"} onClick={() => play(t)}>
              <Icon name={on === t.id ? "pause" : "play"} size={13} /></button>
            <div className="song-text"><b>{t.name}</b> <span>{t.mood}</span><div title={`Good for ${t.good_for}`}>{wait === t.id ? "Getting it ready…" : `For ${t.good_for}`}</div></div>
            <span className="mono dim">{fmtTime(t.duration, false)}</span>
            <button className="btn sm" disabled={adding !== null} onClick={() => use(t)} aria-label={`Add ${t.name}`}>{adding === t.id ? "Adding…" : "Add"}</button>
            {on === t.id && <i style={{ width: `${at * 100}%` }} />}
          </div>
        ))}
      </div>
    </div>
  );
}
