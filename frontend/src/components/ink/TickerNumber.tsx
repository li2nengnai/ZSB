import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { DUR, EASE } from "@/lib/motion";

export interface TickerNumberProps {
  value: number;
  decimals?: 0 | 1;
  prefix?: string;
  suffix?: string;
  className?: string;
}

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function TickerNumber({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  className = "",
}: TickerNumberProps) {
  const reduced = useReducedMotion();
  const isFirstRef = useRef(true);

  useEffect(() => {
    isFirstRef.current = false;
  }, []);

  const safeVal = Number.isFinite(value) ? value : 0;
  const formattedNum = safeVal.toFixed(decimals);
  const fullText = `${prefix}${formattedNum}${suffix}`;
  const chars = Array.from(formattedNum);

  return (
    <span
      aria-label={fullText}
      className={`font-mono-index inline-flex items-baseline leading-none ${className}`}
    >
      {prefix && <span aria-hidden="true">{prefix}</span>}
      {chars.map((ch, idx) => {
        const digit = ch >= "0" && ch <= "9" ? Number(ch) : -1;
        if (digit < 0) {
          return (
            <span key={`sep-${idx}`} aria-hidden="true">
              {ch}
            </span>
          );
        }
        return (
          <span
            key={`col-${chars.length - idx}`}
            aria-hidden="true"
            className="inline-block overflow-hidden align-baseline"
            style={{ height: "1em", lineHeight: "1em" }}
          >
            <motion.span
              className="flex flex-col"
              initial={false}
              animate={{ y: `-${digit}em` }}
              transition={
                reduced || isFirstRef.current
                  ? { duration: 0 }
                  : { duration: DUR.slow + 0.1, ease: EASE.out }
              }
            >
              {DIGITS.map((d) => (
                <span
                  key={d}
                  className="block text-center"
                  style={{ height: "1em", lineHeight: "1em" }}
                >
                  {d}
                </span>
              ))}
            </motion.span>
          </span>
        );
      })}
      {suffix && <span aria-hidden="true">{suffix}</span>}
    </span>
  );
}
