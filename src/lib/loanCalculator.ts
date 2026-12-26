import type { Loan, LoanCalculationMethod, LoanInterestPeriod } from '../types/ledger';

export interface LoanScheduleSummary {
  principal: number;
  interestRate: number;
  interestRatePeriod: LoanInterestPeriod;
  calculationMethod: LoanCalculationMethod;
  durationMonths: number;
  monthlyEmi: number;
  totalInterest: number;
  totalPayable: number;
  expectedEndDate?: string;
  progressPct: number;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeExpectedEndDate(startDate?: string, durationMonths?: number): string | undefined {
  if (!startDate || !durationMonths || !Number.isInteger(durationMonths) || durationMonths <= 0) {
    return undefined;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
  if (!match) return undefined;
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const targetMonth = new Date(y, m + durationMonths, 1);
  const yy = targetMonth.getFullYear();
  const targetMonthIndex = targetMonth.getMonth();
  const monthLength = new Date(yy, targetMonthIndex + 1, 0).getDate();
  const mm = String(targetMonthIndex + 1).padStart(2, '0');
  const dd = String(Math.min(d, monthLength)).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function computeLoanSchedule(params: {
  principal: number;
  remainingAmount?: number;
  interestRate?: number;
  interestRatePeriod?: LoanInterestPeriod;
  calculationMethod?: LoanCalculationMethod;
  durationMonths?: number;
  startDate?: string;
}): LoanScheduleSummary {
  const principal = Math.max(0, roundMoney(params.principal));
  const rate = Math.max(0, params.interestRate ?? 0);
  const period: LoanInterestPeriod = params.interestRatePeriod ?? 'annual';
  const method: LoanCalculationMethod =
    rate === 0 ? 'zero_interest' : (params.calculationMethod ?? 'reducing_balance');
  const durationMonths = Math.max(1, Math.trunc(params.durationMonths ?? 12));

  const monthlyRate = period === 'annual' ? rate / 12 / 100 : rate / 100;

  let monthlyEmi = 0;
  let totalPayable = principal;
  let totalInterest = 0;

  if (principal > 0) {
    if (method === 'zero_interest' || monthlyRate === 0) {
      monthlyEmi = roundMoney(principal / durationMonths);
      totalPayable = principal;
      totalInterest = 0;
    } else if (method === 'flat') {
      totalInterest = roundMoney(principal * monthlyRate * durationMonths);
      totalPayable = roundMoney(principal + totalInterest);
      monthlyEmi = roundMoney(totalPayable / durationMonths);
    } else {
      // Reducing-balance EMI = P * r * (1+r)^n / ((1+r)^n - 1)
      const factor = Math.pow(1 + monthlyRate, durationMonths);
      const rawEmi = (principal * monthlyRate * factor) / (factor - 1);
      monthlyEmi = roundMoney(rawEmi);
      totalPayable = roundMoney(monthlyEmi * durationMonths);
      totalInterest = roundMoney(Math.max(0, totalPayable - principal));
    }
  }

  const remaining = params.remainingAmount ?? principal;
  const paidPrincipal = Math.max(0, principal - remaining);
  const progressPct = principal > 0 ? Math.min(100, Math.round((paidPrincipal / principal) * 100)) : 0;

  return {
    principal,
    interestRate: rate,
    interestRatePeriod: period,
    calculationMethod: method,
    durationMonths,
    monthlyEmi,
    totalInterest,
    totalPayable,
    expectedEndDate: computeExpectedEndDate(params.startDate, durationMonths),
    progressPct,
  };
}

export function computeLoanRepaymentBreakdown(
  loan: Pick<Loan, 'remainingAmount' | 'interestRate' | 'interestRatePeriod' | 'calculationMethod'>,
  paymentAmount: number,
): { principalAmount: number; interestAmount: number; nextRemainingBalance: number } {
  const cleanPayment = roundMoney(Math.max(0, paymentAmount));
  if (cleanPayment <= 0 || loan.remainingAmount <= 0) {
    return { principalAmount: 0, interestAmount: 0, nextRemainingBalance: loan.remainingAmount };
  }
  const rate = Math.max(0, loan.interestRate ?? 0);
  const method = rate === 0 ? 'zero_interest' : (loan.calculationMethod ?? 'reducing_balance');
  const monthlyRate =
    (loan.interestRatePeriod ?? 'annual') === 'annual' ? rate / 12 / 100 : rate / 100;

  let interestAmount = 0;
  if (method === 'reducing_balance' && monthlyRate > 0) {
    interestAmount = Math.min(cleanPayment, roundMoney(loan.remainingAmount * monthlyRate));
  }
  const rawPrincipal = roundMoney(Math.max(0, cleanPayment - interestAmount));
  const principalAmount = Math.min(loan.remainingAmount, rawPrincipal > 0 ? rawPrincipal : cleanPayment);
  const nextRemainingBalance = roundMoney(Math.max(0, loan.remainingAmount - principalAmount));

  return {
    principalAmount,
    interestAmount: roundMoney(Math.max(0, Math.min(interestAmount, cleanPayment - principalAmount))),
    nextRemainingBalance,
  };
}
