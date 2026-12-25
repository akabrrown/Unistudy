'use client';

import React from 'react';
import { motion, type HTMLMotionProps } from 'motion/react';
import { useAppReducedMotion } from '@/lib/motion';

type RevealProps = {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  y?: number;
  once?: boolean;
} & Omit<HTMLMotionProps<'div'>, 'children' | 'className'>;

export function Reveal({ children, className, delay = 0, y = 24, once = true, ...rest }: RevealProps) {
  const reduced = useAppReducedMotion();

  if (reduced) {
    return <div className={className} {...(rest as any)}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once, margin: '-80px' }}
      transition={{ duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}
