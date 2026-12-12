import React, { useEffect, useRef, useState } from 'react';
import { soundEngine } from '../audio/soundEngine';
import { SLAM_BOOK_CONFIG } from '../config';
import type { CustomVideoInfo } from '../types';

interface OpeningSequenceProps {
  ownerName: string;
  customVideo: CustomVideoInfo;
  onComplete: () => void;
}

export const OpeningSequence: React.FC<OpeningSequenceProps> = ({
  ownerName,
  customVideo,
  onComplete,
}) => {
  const [useFallback3D, setUseFallback3D] = useState(!customVideo.available);
  const [phase, setPhase] = useState<'closed' | 'cover-open' | 'flip-1' | 'flip-2' | 'flip-3' | 'handoff'>('closed');
  const completedRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const finish = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    onComplete();
  };

  useEffect(() => {
    if (useFallback3D) return;
    const video = videoRef.current;
    if (!video) {
      setUseFallback3D(true);
      return;
    }

    let pageTimer1: number | undefined;
    let pageTimer2: number | undefined;
    let safetyTimer: number | undefined;

    const handlePlay = () => {
      soundEngine.playCoverThump();
      pageTimer1 = window.setTimeout(() => soundEngine.playPageFlip(0.85), 950);
      pageTimer2 = window.setTimeout(() => soundEngine.playPageFlip(0.75), 1450);
    };

    const handleError = () => {
      setUseFallback3D(true);
    };

    const handleEnded = () => {
      setPhase('handoff');
      window.setTimeout(finish, 260);
    };

    video.addEventListener('play', handlePlay);
    video.addEventListener('error', handleError);
    video.addEventListener('ended', handleEnded);

    video.play().catch(() => {
      setUseFallback3D(true);
    });

    safetyTimer = window.setTimeout(() => {
      if (!completedRef.current && video.paused) {
        setUseFallback3D(true);
      }
    }, 3500);

    return () => {
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('error', handleError);
      video.removeEventListener('ended', handleEnded);
      if (pageTimer1) clearTimeout(pageTimer1);
      if (pageTimer2) clearTimeout(pageTimer2);
      if (safetyTimer) clearTimeout(safetyTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useFallback3D]);

  useEffect(() => {
    if (!useFallback3D) return;

    const timers: number[] = [];

    timers.push(
      window.setTimeout(() => {
        setPhase('cover-open');
        soundEngine.playCoverThump();
      }, 240)
    );

    timers.push(
      window.setTimeout(() => {
        setPhase('flip-1');
        soundEngine.playPageFlip(0.95);
      }, 920)
    );

    timers.push(
      window.setTimeout(() => {
        setPhase('flip-2');
        soundEngine.playPageFlip(0.85);
      }, 1260)
    );

    timers.push(
      window.setTimeout(() => {
        setPhase('flip-3');
        soundEngine.playPageFlip(0.75);
      }, 1580)
    );

    timers.push(
      window.setTimeout(() => {
        setPhase('handoff');
      }, 2050)
    );

    timers.push(
      window.setTimeout(() => {
        finish();
      }, 2420)
    );

    return () => {
      timers.forEach((t) => clearTimeout(t));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useFallback3D]);

  const isCoverOpened = phase !== 'closed';
  const flip1 = phase === 'flip-1' || phase === 'flip-2' || phase === 'flip-3' || phase === 'handoff';
  const flip2 = phase === 'flip-2' || phase === 'flip-3' || phase === 'handoff';
  const flip3 = phase === 'flip-3' || phase === 'handoff';

  return (
    <div className={`opening-stage ${phase === 'handoff' ? 'is-handoff' : ''}`}>
      <div className="desk-spotlight" aria-hidden="true" />

      {!useFallback3D ? (
        <div className="alpha-video-wrapper">
          <video
            ref={videoRef}
            className="alpha-opening-video"
            playsInline
            muted
            autoPlay
            preload="auto"
          >
            {customVideo.movUrl && (
              <source src={customVideo.movUrl} type='video/quicktime; codecs="hvc1"' />
            )}
            {customVideo.mp4Url && (
              <source src={customVideo.mp4Url} type='video/mp4; codecs="hvc1"' />
            )}
            {customVideo.webmUrl && (
              <source src={customVideo.webmUrl} type="video/webm" />
            )}
          </video>
        </div>
      ) : (
        <div className="hero-book-perspective" aria-label="Opening green slam book animation">
          <div className={`hero-book-3d ${isCoverOpened ? 'is-open' : ''}`}>
            <div className="hero-back-board" />

            <div className="hero-page-block">
              <div className="hero-page-base cream-paper">
                <div className="hero-base-lines" />
                <div className="hero-base-title">{ownerName}&apos;s Slam Book</div>
                <div className="hero-base-sub">Opening your pages...</div>
              </div>

              <div className={`hero-flip-sheet sheet-3 cream-paper ${flip3 ? 'is-flipped' : ''}`}>
                <div className="sheet-sheen" />
              </div>
              <div className={`hero-flip-sheet sheet-2 cream-paper ${flip2 ? 'is-flipped' : ''}`}>
                <div className="sheet-sheen" />
              </div>
              <div className={`hero-flip-sheet sheet-1 cream-paper ${flip1 ? 'is-flipped' : ''}`}>
                <div className="sheet-sheen" />
              </div>
            </div>

            <div className={`hero-front-cover ${isCoverOpened ? 'is-flipped' : ''}`}>
              <div className="cover-front-face leather-green">
                <div className="leather-spine-band band-1" />
                <div className="leather-spine-band band-2" />
                <div className="leather-spine-band band-3" />
                <div className="leather-spine-crease" />

                <div className="brass-corner tl" />
                <div className="brass-corner tr" />
                <div className="brass-corner bl" />
                <div className="brass-corner br" />

                <div className="gold-stitched-frame">
                  <div className="gold-emblem">✦</div>
                  <div className="gold-foil-label">Personal Keepsake</div>
                  <h1 className="gold-foil-title">
                    {ownerName}
                    <span>Slam Book</span>
                  </h1>
                  <div className="gold-foil-roll">{SLAM_BOOK_CONFIG.rollNo}</div>
                  <div className="gold-divider" />
                  <p className="gold-foil-sub">Memories • Secrets • Wishes</p>
                </div>

                <div className="crimson-ribbon" />
              </div>

              <div className="cover-inner-face">
                <div className="endpaper-frame">
                  <span>Ex Libris</span>
                  <strong>{ownerName}</strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <button type="button" className="skip-opening-btn" onClick={finish}>
        Skip intro →
      </button>
    </div>
  );
};
