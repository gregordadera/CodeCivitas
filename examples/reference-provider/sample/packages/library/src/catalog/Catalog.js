import { Book } from "./Book.js";

/** The books the library owns, by title. */
export class Catalog {
  #books = new Map();

  add(title, author) {
    const book = new Book(title, author);
    this.#books.set(title, book);
    return book;
  }

  find(title) {
    const book = this.#books.get(title);
    if (!book) {
      throw new Error(`The library has no book called ${title}`);
    }
    return book;
  }

  available() {
    const free = [];
    for (const book of this.#books.values()) {
      if (book instanceof Book && book.onShelf) {
        free.push(book);
      }
    }
    return free;
  }
}
