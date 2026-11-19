import { AnimatePresence, motion } from "motion/react";

export const easeOut = [0.22, 1, 0.36, 1] as const;

/**
 * Opens and closes its content in place, so messages that answer an action push the page
 * aside smoothly instead of jumping. Render with `show` rather than conditionally.
 */
export function Reveal({
  show,
  children,
  className,
}: {
  show: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          className={className}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.28, ease: easeOut }}
          style={{ overflow: "hidden" }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
