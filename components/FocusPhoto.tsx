"use client";

import { useEffect, useRef } from "react";

/** 1.23: a close-up that comes into focus, like a lens, the first time it is seen. */
export default function FocusPhoto(props: React.ImgHTMLAttributes<HTMLImageElement> & { alt: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const element = image.current;
    if (!element || !window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    if (element.getBoundingClientRect().top < window.innerHeight) return;
    element.classList.add("out-of-focus");
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      element.classList.remove("out-of-focus");
      seen.disconnect();
    }, { threshold: 0.2 });
    seen.observe(element);
    return () => seen.disconnect();
  }, []);
  const { alt, ...rest } = props;
  return <img ref={image} alt={alt} {...rest} className={`focus-photo ${props.className ?? ""}`} />;
}
