import { Book } from "../catalog/Book.js";

/** Asks the shared catalogue of the libraries for books this one does not own. */
export class BookFinder {
  async byTitle(title) {
    const response = await fetch(`/api/books/${title}`);
    const found = await response.json();
    return new Book(found.title, found.author);
  }

  async reserve(title, member) {
    await fetch("/api/reservations", { method: "POST", body: `${title} for ${member}` });
  }

  async follow(link) {
    return fetch(link);
  }
}
