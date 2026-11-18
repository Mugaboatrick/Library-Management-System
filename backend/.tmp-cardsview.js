const fs=require('fs');
const p='C:/Users/PatrickMugabo/Documents/hope haven school library management/frontend/src/pages/admin/Books.jsx';
let s=fs.readFileSync(p,'utf8');
// Replace card grid opening condition
s=s.replace(
`          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 mb-6">`,
`          {!search.trim() && !selectedFilter && (\n            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3 mb-6">`
);
// Close div after E-books card: add conditional close for grid
s=s.replace(
`            </button>
          </div>

          <div className="bg-white rounded-lg border border-gray-200 p-3 mb-4">`,
`            </button>
          </div>
          )}
          {!search.trim() && !selectedFilter && null}

          <div className="bg-white rounded-lg border border-gray-200 p-3 mb-4">`
);
// Make inventory list only visible when category selected or searched
s=s.replace(
`          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">`,
`          {(selectedFilter || search.trim()) && (\n            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">`
);
// Add close paren after table containing div's matching close before {!loading...
// Find end of table block: marker for closing \n          </div>\n        </>\n      )}
const endMarker=`          </div>
        </>

      )}`;
const fixedEnd=`          </div>
        </>

      )}`;
s=s.replace(endMarker, fixedEnd);
// Also adjust back button label
s=s.replace("← All Categories", "← Back to categories");
fs.writeFileSync(p,s);
console.log('done');
process.exit(0);
