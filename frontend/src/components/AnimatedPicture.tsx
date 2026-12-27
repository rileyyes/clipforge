import React from "react";
import { pictureUrl } from "../pictures";
import { frameAt, type Anim } from "../timeline/imageov";

/** A project picture. An animated one shows the frame for `u` seconds since it appeared (as the
 *  export does), so scrubbing and pausing work; a still is a plain image. */
export default function AnimatedPicture({ projectId, asset, anim, u, style, testid }: {
  projectId: string; asset: string; anim?: Anim | null; u: number; style?: React.CSSProperties; testid?: string;
}) {
  if (!anim) return <img alt="" draggable={false} data-testid={testid} src={pictureUrl(projectId, asset)} style={{ display: "block", maxWidth: "none", ...style }} />;
  const i = frameAt(anim, u), c = i % anim.cols, r = Math.floor(i / anim.cols);
  return <div data-testid={testid} data-frame={i} style={{
    display: "block", aspectRatio: `${anim.w} / ${anim.h}`, backgroundImage: `url(${pictureUrl(projectId, asset)}/sheet)`, backgroundRepeat: "no-repeat",
    backgroundSize: `${anim.cols * 100}% ${anim.rows * 100}%`,
    backgroundPosition: `${anim.cols > 1 ? (c / (anim.cols - 1)) * 100 : 0}% ${anim.rows > 1 ? (r / (anim.rows - 1)) * 100 : 0}%`, ...style }} />;
}
