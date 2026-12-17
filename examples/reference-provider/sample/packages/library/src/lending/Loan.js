import { Book } from "../catalog/Book.js";

/** One book lent to one member until a day. */
export class Loan {
  book;
  member;
  due;

  /**
   * @param {Book} book
   */
  constructor(book, member, due) {
    this.book = book;
    this.member = member;
    this.due = due;
  }

  isLate(today) {
    return today > this.due;
  }
}
