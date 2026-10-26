// Shared motion for the whole site: one fast spring, one entry movement.
//
// Everything that animates in uses the same 16px rise on the same spring, so
// pages, cards and table rows feel like parts of one machine rather than each
// having its own idea of easing. MotionConfig in App turns all of it off for
// people who ask their operating system for reduced motion.

import { motion, type Transition, type Variants } from 'framer-motion';
import { Children, isValidElement, type ReactNode } from 'react';

export const SNAPPY_SPRING: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 34,
  mass: 0.7,
};

export const riseIn: Variants = {
  hidden: { opacity: 0, y: 16 },
  shown: { opacity: 1, y: 0, transition: SNAPPY_SPRING },
};

const staggerParent: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: 0.05, delayChildren: 0.02 } },
};

/**
 * A container whose direct children rise in one after another.
 *
 * Each child is wrapped in a motion element, so this works with any markup;
 * the wrapper is a plain block (or grid item), and `.stagger-item` stretches
 * it so cards in a bento grid still line up.
 */
export function Stagger({
  className,
  children,
  as = 'div',
}: {
  className?: string;
  children: ReactNode;
  as?: 'div' | 'section';
}) {
  const Container = as === 'section' ? motion.section : motion.div;
  return (
    <Container className={className} variants={staggerParent} initial="hidden" animate="shown">
      {/* toArray drops null and false, so a hidden section leaves no empty wrapper. */}
      {Children.toArray(children).map((child, index) => (
        <motion.div
          className="stagger-item"
          variants={riseIn}
          key={isValidElement(child) && child.key !== null ? child.key : index}
        >
          {child}
        </motion.div>
      ))}
    </Container>
  );
}
