const fs = require('fs');
const file = 'C:/Users/PatrickMugabo/Documents/hope haven school library management/frontend/src/pages/admin/Books.jsx';
let s = fs.readFileSync(file, 'utf8');

// Header columns.
s = s.replace(
 'Author / Subject</th><th className="text-left px-4 py-3 font-semibold text-gray-600">Category / Format</th><th className="text-left px-4 py-3 font-semibold text-gray-600">Available / Total</th><th className="text-left px-4 py-3 font-semibold text-gray-600">Shelf Location</th>',
 'Author</th><th className="text-left px-4 py-3 font-semibold text-gray-600">Subject</th><th className="text-left px-4 py-3 font-semibold text-gray-600">Category</th><th className="text-left px-4 py-3 font-semibold text-gray-600">Available</th><th className="text-left px-4 py-3 font-semibold text-gray-600">Location</th>'
);

// E-book row columns.
s = s.replace(
 '<td className="px-4 py-3 text-gray-600">{item.subject || \'Digital\'} {item.format}</td><td className="px-4 py-3 text-gray-600">Online</td><td className="px-4 py-3 font-mono text-xs text-gray-500">Online</td>',
 '<td className="px-4 py-3 text-gray-600">{item.subject || \'Digital\'}</td><td className="px-4 py-3 text-gray-600">{item.category || item.section || \'E-Book\'}</td><td className="px-4 py-3 text-gray-600">Online</td><td className="px-4 py-3 font-mono text-xs text-gray-500">-</td>'
);

// Physical row columns.
s = s.replace(
 '<td className="px-4 py-3 text-gray-600">{item.category}</td><td className="px-4 py-3 text-gray-600">{item.available} of {item.total_copies}</td><td className="px-4 py-3 font-mono text-xs text-gray-500">{item.shelf_location || \'-\'}</td>',
 '<td className="px-4 py-3 text-gray-600">{item.subject || \'-\'}</td><td className="px-4 py-3 text-gray-600">{item.category}</td><td className="px-4 py-3"><span className="inline-flex items-center justify-center min-w-[2rem] px-1.5 py-0.5 bg-green-50 text-green-700 ring-1 ring-green-100 rounded-md text-xs font-semibold">{item.available}</span></td><td className="px-4 py-3 font-mono text-xs text-gray-500">{item.shelf_location || \'-\'}</td>'
);

// E-book availability text for digital rows already changed from Status to category.
// Physical empty-state colSpan from 7 to 8.
s = s.replace('colSpan="7"', 'colSpan="8"');

let withActions = s.replace(
  '<td className="px-4 py-3 whitespace-nowrap"><button type="button" onClick={() => navigate(\'/admin/books/\' + item.id)} className="text-xs text-primary-700 hover:underline">Details</button><button type="button" onClick={() => navigate(\'/admin/books/\' + item.id + \'/copies\')} className="ml-2 text-xs text-blue-600 hover:underline">Copies</button><button type="button" onClick={() => handleAddCopies(item.id)} className="ml-2 text-xs text-blue-600 hover:underline">Add Copies</button>{item.has_loan_history ? <button type="button" onClick={() => setRetireModal({ copyId: null, book: item, reason: \'DAMAGED\', notes: \'\' })} className="ml-2 text-xs text-amber-600 hover:underline">Retire</button> : <button type="button" onClick={() => handleDeleteBook(item)} className="ml-2 text-xs text-red-500 hover:underline">Delete</button>}</td>',
  '<td className="px-4 py-3 whitespace-nowrap"><div className="flex flex-wrap gap-1.5"><button type="button" onClick={() => toast.info(\'Details are on the Book Details page.\')} title="View details" className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-blue-50 text-blue-700 hover:bg-blue-100" aria-label="View details">i</button><button type="button" onClick={() => toast.info(\'Copy management is on the Book Copies page.\')} title="Manage copies" className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-[#f6fbe7] text-[#3f6115] hover:bg-[#8DC640]/20" aria-label="Manage copies">#</button><button type="button" onClick={() => handleAddCopies(item.id)} title="Add copies" className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-gray-50 text-gray-700 hover:bg-gray-100" aria-label="Add copies">+</button>{item.has_loan_history ? <button type="button" onClick={() => setRetireModal({ copyId: null, book: item, reason: \'DAMAGED\', notes: \'\' })} title="Retire" className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-amber-50 text-amber-700 hover:bg-amber-100" aria-label="Retire">!</button> : <button type="button" onClick={() => handleDeleteBook(item)} title="Delete" className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-red-50 text-red-600 hover:bg-red-100" aria-label="Delete">x</button>}</div></td>'
);

if (withActions === s) {
  console.log('actions replacement did not find its target');
} else {
  console.log('actions replacement succeeded');
}

fs.writeFileSync(file, withActions, 'utf8');
console.log('done');
process.exit(0);
"