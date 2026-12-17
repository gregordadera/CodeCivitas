import { Status } from "./status";

/** Keeps the orders of the shop. */
export class OrderService {
  private orders: string[] = [];

  /** Adds an order. */
  add(id: string): number {
    this.orders.push(id);
    return this.orders.length;
  }

  /** The one service. */
  static create(): OrderService {
    return new OrderService();
  }

  status(): Status {
    return this.orders.length > 0 ? Status.Open : Status.Empty;
  }
}

export namespace Pricing {
  export const rate = 0.19;
  export function gross(net: number): number {
    return net * (1 + rate);
  }
}

export const settings = { currency: "EUR" };

export function calculateTotal(prices: number[]): number {
  let sum = 0;
  for (const p of prices) sum += Pricing.gross(p);
  return sum;
}
