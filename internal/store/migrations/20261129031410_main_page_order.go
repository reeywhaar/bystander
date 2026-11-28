package migrations

// Where a page sits in the strip of tabs, once somebody has moved it there.
//
// NULL until then, and that is why it is nullable rather than numbered from the start. A page
// nobody has arranged sorts after the ones somebody has, oldest first — which is the order every
// page had before this, so nothing moves on the day it ships. And a page made later lands at the
// end of the strip without the three places that make pages having to know there is an order.
//
// The main page is first whatever this says: it is the page at /, and the first tab is where
// somebody looks for it.
var mainPageOrder = Migration{
	Name: "20261129031410_main_page_order",
	Up: exec(`
ALTER TABLE pages ADD COLUMN position INTEGER;
`),
}
