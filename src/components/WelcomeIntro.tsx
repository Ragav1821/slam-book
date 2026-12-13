import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Heart, KeyRound, Sparkles, Star } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { formatOwnerReadableName } from '../config';
import type { OwnerPhoto } from '../types';

interface WelcomeIntroProps {
  ownerName: string;
  coverPhotoUrl: string;
  galleryPhotos: OwnerPhoto[];
  onBegin: () => void;
  onOpenOwnerPin: () => void;
}

const APPROACH_STEPS = [
  {
    num: '1',
    title: 'Explore',
    body: "Take a look at the photos and memories I've shared.",
  },
  {
    num: '2',
    title: 'Remember',
    body: 'Think about the moments, fun, conversations, and experiences we’ve had together.',
  },
  {
    num: '3',
    title: 'Share',
    body: 'Answer the Slam Book questions honestly. There are no right or wrong answers.',
  },
  {
    num: '4',
    title: 'Make It Personal',
    body: 'Add your own photos, thoughts, funny incidents, and special messages.',
  },
  {
    num: '5',
    title: 'Leave a Memory',
    body: 'Complete your page and enjoy the greeting card at the end.',
  },
];

export const WelcomeIntro: React.FC<WelcomeIntroProps> = ({
  ownerName,
  coverPhotoUrl,
  galleryPhotos,
  onBegin,
  onOpenOwnerPin,
}) => {
  const [pageIndex, setPageIndex] = useState<0 | 1 | 2>(0);
  const [failedSrcs, setFailedSrcs] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const readableOwner = formatOwnerReadableName(ownerName);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [pageIndex]);

  const markImgFailed = (src: string) => {
    setFailedSrcs((prev) => ({ ...prev, [src]: true }));
  };

  const goToPage = (next: 0 | 1 | 2) => {
    soundEngine.unlock();
    soundEngine.playPageFlip(0.85);
    setPageIndex(next);
  };

  const handleBeginClick = () => {
    soundEngine.unlock();
    soundEngine.playPageFlip(0.95);
    onBegin();
  };

  const memoryPhotoA = galleryPhotos[0]?.url && !failedSrcs[galleryPhotos[0].url] ? galleryPhotos[0].url : null;
  const memoryPhotoB = galleryPhotos[1]?.url && !failedSrcs[galleryPhotos[1].url] ? galleryPhotos[1].url : null;
  const memoryPhotoC = galleryPhotos[2]?.url && !failedSrcs[galleryPhotos[2].url] ? galleryPhotos[2].url : null;
  const hasCoverPhoto = Boolean(coverPhotoUrl) && !failedSrcs[coverPhotoUrl];

  return (
    <section className="intro-stage" aria-label="Personal welcome and memories introduction">
      <div className="intro-journal-shell" data-testid="welcome-intro-journal">
        <div className="intro-journal-ribbon" aria-hidden="true" />
        <div className="intro-top-bar">
          <span className="intro-eyebrow">
            <Sparkles size={13} />
            <span>{ownerName}’s Memory Journal</span>
          </span>
          <span className="intro-page-pill" aria-live="polite">
            Page {pageIndex + 1} of 3
          </span>
        </div>

        <div ref={scrollRef} className="intro-scroll-area" key={pageIndex}>
          {pageIndex === 0 && (
            <article className="intro-page-content intro-page-1" data-testid="intro-page-1">
              <div className="intro-hero-split">
                <div className="intro-hero-copy">
                  <div className="intro-ornament-row" aria-hidden="true">
                    <Star size={13} className="orn-star" />
                    <span className="orn-line" />
                    <Heart size={14} className="orn-heart" />
                    <span className="orn-line" />
                    <Star size={13} className="orn-star" />
                  </div>

                  <h1 className="intro-main-heading">A Little Walk Through Our Memories ❤️</h1>

                  <p className="intro-lead-greeting">Welcome to My Slam Book!</p>

                  <div className="intro-prose-stack">
                    <p>
                      This isn&apos;t just a website. It&apos;s a little collection of memories,
                      friendships, photos, and moments that made our journey special.
                    </p>
                    <p>
                      I&apos;ve shared some photos and memories here. Take a little time to explore
                      them, remember those moments we shared, and relive the happiness behind every
                      picture.
                    </p>
                    <p>
                      Some pictures may bring back funny memories, some may remind you of beautiful
                      days, and some may make you smile without even realising it.
                    </p>
                  </div>
                </div>

                <div className="intro-polaroid-cluster" aria-hidden="true">
                  <figure className="intro-mini-polaroid tilt-left">
                    <span className="intro-tape" />
                    {memoryPhotoA ? (
                      <img
                        src={memoryPhotoA}
                        alt=""
                        loading="eager"
                        onError={() => markImgFailed(memoryPhotoA)}
                      />
                    ) : (
                      <div className="intro-deco-photo pink">
                        <Heart size={24} />
                        <span>Sweet Days</span>
                      </div>
                    )}
                    <figcaption>Moments Kept</figcaption>
                  </figure>

                  <figure className="intro-mini-polaroid tilt-right">
                    <span className="intro-tape blue" />
                    {memoryPhotoB ? (
                      <img
                        src={memoryPhotoB}
                        alt=""
                        loading="eager"
                        onError={() => markImgFailed(memoryPhotoB)}
                      />
                    ) : (
                      <div className="intro-deco-photo blue">
                        <Sparkles size={24} />
                        <span>Our Smiles</span>
                      </div>
                    )}
                    <figcaption>Little Treasures</figcaption>
                  </figure>
                </div>
              </div>

              <div className="intro-approach-section">
                <h2 className="intro-subheading">How to Approach This Slam Book</h2>
                <ol className="intro-approach-list">
                  {APPROACH_STEPS.map((step) => (
                    <li key={step.num} className="intro-approach-item">
                      <span className="intro-step-badge">{step.num}</span>
                      <div>
                        <strong>{step.title}</strong>
                        <p>{step.body}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>

              <aside className="intro-small-note">
                <span className="intro-note-tape" aria-hidden="true" />
                <h3>A Small Note</h3>
                <p>
                  I know I haven&apos;t had many conversations with some of you, and we may not
                  have shared many moments personally.
                </p>
                <p>But that doesn&apos;t mean you aren&apos;t part of this journey.</p>
                <p>
                  Through this Slam Book, I&apos;d love to know more about you, hear your thoughts,
                  share a few smiles, and create a small memory together.
                </p>
                <p>
                  Whether we&apos;ve been close friends, classmates, or just familiar faces, I&apos;m
                  happy you&apos;re here.
                </p>
                <p className="intro-note-highlight">
                  Sometimes, even a small interaction can become a beautiful memory. ❤️
                </p>
              </aside>
            </article>
          )}

          {pageIndex === 1 && (
            <article className="intro-page-content intro-page-2" data-testid="intro-page-2">
              <div className="intro-letter-header">
                <div className="intro-ornament-row" aria-hidden="true">
                  <Heart size={14} className="orn-heart" />
                  <span className="orn-line" />
                  <span className="intro-hand-tag">From My Heart</span>
                  <span className="orn-line" />
                  <Heart size={14} className="orn-heart" />
                </div>
                <h1 className="intro-main-heading">A Few Things From My Heart ❤️</h1>
              </div>

              <div className="intro-letter-sheet">
                <section className="intro-letter-section tone-cream">
                  <h2>No Hesitation, Just Be Yourself!</h2>
                  <p>There is something I want to tell you all.</p>
                  <p>
                    There might be many things you wanted to tell me but never got the chance to
                    say in person. Maybe because of hesitation, lack of time, or simply because we
                    never had that kind of conversation.
                  </p>
                  <p>
                    Through this Slam Book, you can share those things with me without hesitation.
                  </p>
                  <p className="intro-list-label">Anything you feel like sharing:</p>
                  <ul className="intro-bullet-list">
                    <li>Your thoughts and opinions.</li>
                    <li>Funny incidents and unforgettable experiences.</li>
                    <li>Suggestions or feedback.</li>
                    <li>Your feelings.</li>
                    <li>Things you have never told me face-to-face.</li>
                  </ul>
                  <p>Don&apos;t worry about being formal. Be honest and be yourself.</p>
                  <p className="intro-warm-closing">I would genuinely love to know what you think!</p>
                </section>

                <section className="intro-letter-section tone-blush">
                  <h2>One More Thing… I&apos;m Sorry ❤️</h2>
                  <p>
                    If I have ever hurt any of you, knowingly or unknowingly, through my words,
                    actions, jokes, or behaviour, I&apos;m truly sorry.
                  </p>
                  <p>
                    Maybe I didn&apos;t realise it at that time, or maybe I couldn&apos;t understand
                    how you felt.
                  </p>
                  <p>I never intended to hurt anyone.</p>
                  <p>
                    If there is anything you have kept in your heart, you can share it here. I am
                    always willing to listen and understand.
                  </p>
                </section>

                <section className="intro-letter-section tone-blue">
                  <h2>Some Help Stays in Our Hearts Forever!</h2>
                  <p>
                    During my journey, there were some friends who helped me when I needed it,
                    supported me during difficult situations, and stood by me in ways they may not
                    even realise.
                  </p>
                  <p>Some help might have seemed small to you, but it meant a lot to me.</p>
                  <p>
                    I may not always express it properly, and I may not say thank you every time,
                    but I want you to know one thing:
                  </p>
                  <blockquote className="intro-heart-quote">
                    The help and support you gave me during my difficult times are something I will
                    never forget in my entire life.
                  </blockquote>
                  <p>
                    No matter where life takes us or how much time passes, I&apos;ll always remember
                    those moments and the people who stood by me.
                  </p>
                  <p className="intro-warm-closing">Thank you from the bottom of my heart. ❤️</p>
                </section>

                <section className="intro-letter-section tone-beige">
                  <h2>A Special Thank You! 🫶</h2>
                  <p>
                    A big thank you to all my friends and family who have been part of my journey.
                  </p>
                  <p>
                    Thank you for every smile, every conversation, every joke, every memory, every
                    bit of support, and even the smallest moments.
                  </p>
                  <p>
                    Some of you have been very close to me, some of you I haven&apos;t spoken to
                    much, and some of you are far away.
                  </p>
                  <p>But each of you has a place in this collection of memories.</p>

                  <div className="intro-dubai-postcard">
                    {memoryPhotoC ? (
                      <div className="intro-postcard-photo" aria-hidden="true">
                        <img
                          src={memoryPhotoC}
                          alt=""
                          loading="lazy"
                          onError={() => markImgFailed(memoryPhotoC)}
                        />
                      </div>
                    ) : (
                      <div className="intro-postcard-stamp" aria-hidden="true">
                        <Heart size={18} />
                        <span>DXB</span>
                      </div>
                    )}
                    <div className="intro-postcard-body">
                      <h3>A Special Note to My Dubai Friends ❤️</h3>
                      <p>
                        Even with the distance between us, you all hold a special place in my
                        heart.
                      </p>
                      <p className="intro-dubai-love">I really love you guys! ❤️</p>
                      <p>Distance doesn&apos;t change the value of the memories and friendship we share.</p>
                    </div>
                  </div>

                  <p className="intro-warm-closing">
                    And to everyone reading this — thank you for being a part of my journey.
                  </p>
                </section>

                <section className="intro-letter-section tone-finally">
                  <h2>Finally…</h2>
                  <p>I don&apos;t know how everyone will remember these days in the future.</p>
                  <p>But I hope this Slam Book gives us something beautiful to look back on.</p>
                  <p>Years from now, when we open these pages again, I hope we smile and say:</p>
                  <p className="intro-golden-line">&ldquo;Those were some beautiful days!&rdquo;</p>
                  <div className="intro-letter-signoff">
                    <span>With lots of love,</span>
                    <strong>Thank you for being part of my story. ❤️</strong>
                    <span className="intro-owner-sign">— {readableOwner}</span>
                  </div>
                </section>
              </div>
            </article>
          )}

          {pageIndex === 2 && (
            <article className="intro-page-content intro-page-3" data-testid="intro-page-3">
              <div className="intro-final-card">
                <div className="intro-final-frame" aria-hidden="true">
                  <span className="intro-tape" />
                  {hasCoverPhoto ? (
                    <img
                      src={coverPhotoUrl}
                      alt=""
                      onError={() => markImgFailed(coverPhotoUrl)}
                    />
                  ) : (
                    <div className="intro-deco-photo warm">
                      <Heart size={30} />
                      <span>{readableOwner}</span>
                    </div>
                  )}
                </div>

                <div className="intro-ornament-row" aria-hidden="true">
                  <Sparkles size={14} className="orn-star" />
                  <span className="orn-line" />
                  <Heart size={15} className="orn-heart" />
                  <span className="orn-line" />
                  <Sparkles size={14} className="orn-star" />
                </div>

                <h1 className="intro-main-heading">Ready to Create One More Memory?</h1>

                <div className="intro-final-desc">
                  <p className="intro-final-lead">Now it&apos;s your turn!</p>
                  <p>
                    Take your time, answer honestly, share your favourite moments, and make this Slam
                    Book special in your own way.
                  </p>
                  <p className="intro-warm-closing">
                    There are no rules for expressing yourself. Just be yourself!
                  </p>
                </div>

                <button
                  type="button"
                  className="intro-begin-btn"
                  data-testid="intro-begin-btn"
                  onClick={handleBeginClick}
                >
                  Let&apos;s Begin ❤️
                </button>
              </div>
            </article>
          )}
        </div>

        <footer className="intro-footer-nav">
          <button
            type="button"
            className="intro-nav-btn"
            disabled={pageIndex === 0}
            aria-label="Previous welcome page"
            onClick={() => goToPage((pageIndex - 1) as 0 | 1 | 2)}
          >
            <ChevronLeft size={17} />
            <span>Previous</span>
          </button>

          <div className="intro-dots" role="tablist" aria-label="Introduction pages">
            {[0, 1, 2].map((idx) => (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={pageIndex === idx}
                aria-label={`Welcome page ${idx + 1}`}
                className={`intro-dot ${pageIndex === idx ? 'is-active' : ''}`}
                onClick={() => goToPage(idx as 0 | 1 | 2)}
              />
            ))}
          </div>

          {pageIndex < 2 ? (
            <button
              type="button"
              className="intro-nav-btn primary"
              aria-label="Next welcome page"
              onClick={() => goToPage((pageIndex + 1) as 0 | 1 | 2)}
            >
              <span>Next</span>
              <ChevronRight size={17} />
            </button>
          ) : (
            <button
              type="button"
              className="intro-nav-btn primary"
              onClick={handleBeginClick}
            >
              <span>Let&apos;s Begin ❤️</span>
            </button>
          )}
        </footer>
      </div>

      <button type="button" className="owner-secret-trigger intro-owner-pin" onClick={onOpenOwnerPin}>
        <KeyRound size={13} />
        <span>Owner PIN</span>
      </button>
    </section>
  );
};
