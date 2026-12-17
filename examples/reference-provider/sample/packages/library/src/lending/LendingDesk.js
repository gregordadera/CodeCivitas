import { Catalog } from "../catalog/Catalog.js";
import { Notifier } from "../notify/Notifier.js";
import { Loan } from "./Loan.js";
import { lateFee } from "./fees.js";

/** Where books are lent and taken back. */
export class LendingDesk {
  #catalog;
  #notifier;
  #loans = [];

  /**
   * @param {Catalog} catalog
   * @param {Notifier} notifier
   */
  constructor(catalog, notifier) {
    this.#catalog = catalog;
    this.#notifier = notifier;
  }

  lend(title, member, due) {
    const book = this.#catalog.find(title);
    if (!book.onShelf) {
      throw new Error(`${book.describe()} is lent already`);
    }
    book.onShelf = false;
    const loan = new Loan(book, member, due);
    this.#loans.push(loan);
    this.#notifier.notify(member, `You have ${book.describe()} until ${due.toDateString()}`);
    return loan;
  }

  takeBack(loan, today) {
    loan.book.onShelf = true;
    this.#loans = this.#loans.filter((l) => l !== loan);
    const fee = lateFee(loan, today);
    if (fee > 0) {
      this.#remind(loan, fee);
    }
    return fee;
  }

  #remind(loan, fee) {
    this.#notifier.notify(loan.member, `Late: please pay ${fee.toFixed(2)}`);
  }
}
