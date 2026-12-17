import { Loan } from "./Loan.js";

export const DAILY_FEE = 0.5;

/** What a late loan costs on a day. */
export function lateFee(loan, today) {
  if (!(loan instanceof Loan) || !loan.isLate(today)) {
    return 0;
  }
  return daysBetween(loan.due, today) * DAILY_FEE;
}

export function daysBetween(from, to) {
  return Math.ceil((to - from) / 86400000);
}
