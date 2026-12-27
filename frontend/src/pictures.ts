// Phase 24: the pictures a project has (Effects → Images, the Text tab's pictures, GIFs), shared
// by every panel and the preview: adding one anywhere shows up everywhere.
import { useCallback, useEffect, useState } from "react";
import type { Anim } from "./timeline/imageov";

export interface Pictures { ids: string[]; anims: Record<string, Anim> }
const EVENT = "rjclip-pictures";

export const pictureUrl = (pid: string, id: string) => `/api/projects/${pid}/fx/images/${id}`;
export const PICTURE_TYPES = "image/png,image/jpeg,image/webp,image/gif";

export function usePictures(projectId: string): Pictures & { reload: () => void } {
  const [p, setP] = useState<Pictures>({ ids: [], anims: {} });
  const load = useCallback(() => {
    fetch(`/api/projects/${projectId}/fx/images`).then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setP({ ids: d.images ?? [], anims: d.animations ?? {} })).catch(() => {});
  }, [projectId]);
  useEffect(() => {
    load();
    window.addEventListener(EVENT, load);
    return () => window.removeEventListener(EVENT, load);
  }, [load]);
  return { ...p, reload: load };
}

export const picturesChanged = () => window.dispatchEvent(new Event(EVENT));

export async function uploadPicture(projectId: string, f: File): Promise<string> {
  const r = await fetch(`/api/projects/${projectId}/fx/images`, { method: "POST", headers: { "X-RJClip": "1" }, body: f });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Couldn't add that picture");
  picturesChanged();
  return d.id;
}
