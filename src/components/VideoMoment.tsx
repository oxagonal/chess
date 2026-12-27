/**
 * One line under an answer: the moment of a video on your list that shows this position ("In a video at 14:32: …"), else one
 * about the same kind of endgame, else one with the same pawns. Nothing when no video has any of them. Only ever shown once
 * you've answered: a video says what to play.
 */
import { useEffect, useMemo } from 'react';
import { keyFromFen } from '../lib/chess';
import { endgameKindName, isEndgameKind } from '../lib/endgameKind';
import { kindAt, videosAt, videosLike } from '../lib/videoList';
import { watchUrl } from '../lib/videoMatch';
import { TAG_LEAD } from '../lib/videoTags';
import { formatTimestamp } from '../lib/videoText';
import { updateVideoList, useVideoList } from '../services/videoList';
import './PositionVideos.css';

export function VideoMoment({ fen, ply }: { fen: string; ply: number }) {
  const { packs } = useVideoList();
  useEffect(() => void updateVideoList(), []);
  const found = useMemo(() => {
    if (!packs?.length) return undefined;
    const key = fen.split(' ').length > 4 ? keyFromFen(fen) : fen;
    const [hit] = videosAt(packs, key);
    if (hit) return { ...hit, says: 'In a video' };
    const kind = kindAt(key, ply);
    const [like] = kind ? videosLike(packs, kind) : [];
    return like && { ...like, says: isEndgameKind(kind!) ? `${endgameKindName(kind!)}, in a video` : 'These pawns, in a video' };
  }, [packs, fen, ply]);
  if (!found) return null;
  const { video, first, says } = found;
  return (
    <div className="small video-moment">
      <span className="muted">
        {says} at {formatTimestamp(first)}:
      </span>
      <a href={watchUrl(video.id, Math.max(0, first - TAG_LEAD))} target="_blank" rel="noreferrer" title={video.title}>
        {video.title}
      </a>
    </div>
  );
}
