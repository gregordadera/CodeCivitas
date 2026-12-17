/** A book of the library: what it is, and whether it is on the shelf. */
export class Book {
  title;
  author;
  onShelf = true;

  constructor(title, author) {
    this.title = title;
    this.author = author;
  }

  describe() {
    return `${this.title} by ${this.author}`;
  }
}
