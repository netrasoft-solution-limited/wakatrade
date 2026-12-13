import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { heroSlides, saleCard } from '../../data/storefront';

export function HeroBanners() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduce = useReducedMotion();
  const slide = heroSlides[index];

  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % heroSlides.length), 6000);
    return () => clearInterval(t);
  }, [paused]);

  const go = (dir: 1 | -1) => setIndex((i) => (i + dir + heroSlides.length) % heroSlides.length);

  return (
    <section className="bg-market-paper py-9" aria-label="Featured promotions">
      <div className="mx-auto grid max-w-[1240px] gap-5 px-5 lg:grid-cols-[1fr_390px]">
        <div
          className="relative min-h-[340px] overflow-hidden rounded bg-market-mist"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          aria-roledescription="carousel">
          
          <AnimatePresence initial={false} mode="popLayout">
            <motion.img
              key={slide.id}
              src={slide.image}
              alt=""
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.3, ease: 'easeOut' }}
              className="absolute inset-0 h-full w-full object-cover" />
            
          </AnimatePresence>
          <div className="relative z-10 flex min-h-[340px] items-center p-6 sm:p-8">
          <div className="flex max-w-[360px] flex-col rounded bg-white/85 p-7 backdrop-blur-sm sm:p-9">
            <h2 className="text-3xl font-medium leading-tight text-market-ink">{slide.title}</h2>
            <p className="mt-4 text-sm leading-relaxed text-market-ink/80">{slide.body}</p>
            <Link to="/get-started" className="mt-7 inline-flex h-10 w-fit items-center rounded-sm bg-market-ink px-6 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-market-amber hover:text-market-ink">
              Get Started
            </Link>
          </div>
          </div>
          <div className="absolute bottom-5 right-5 z-10 flex gap-1.5">
            <ArrowButton label="Previous slide" onClick={() => go(-1)}>
              <ChevronLeftIcon className="h-3.5 w-3.5" />
            </ArrowButton>
            <ArrowButton label="Next slide" onClick={() => go(1)} accent>
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </ArrowButton>
          </div>
        </div>

        <div className="relative min-h-[340px] overflow-hidden rounded bg-market-amber">
          <img src={saleCard.image} alt="" className="absolute inset-y-0 right-0 h-full w-3/4 object-cover object-right mix-blend-multiply" />
          <div className="relative z-10 flex h-full flex-col p-8 sm:p-12">
            <h2 className="text-3xl font-semibold text-market-ink">{saleCard.title}</h2>
            <p className="mt-6 text-sm text-market-ink">{saleCard.body}</p>
            <p className="text-sm text-market-ink">{saleCard.detail}</p>
            <Link to={saleCard.to} className="mt-auto inline-flex h-10 w-fit items-center rounded-sm bg-white px-6 text-sm font-medium text-market-ink shadow-sm transition-colors duration-150 hover:bg-market-ink hover:text-white">
              Shop Now
            </Link>
          </div>
        </div>
      </div>
    </section>);

}

type ArrowButtonProps = {label: string;onClick: () => void;children: React.ReactNode;accent?: boolean;};

export function ArrowButton({ label, onClick, children, accent }: ArrowButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`flex h-6 w-6 items-center justify-center rounded-sm border transition-colors duration-150 ${
      accent ?
      'border-market-amber bg-market-amber text-market-ink hover:bg-market-amberDark' :
      'border-neutral-200 bg-white text-market-ink hover:border-neutral-400'}`
      }>
      
      {children}
    </button>);

}