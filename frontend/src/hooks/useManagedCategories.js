import { useCallback, useEffect, useState } from 'react';
import { categoryService } from '../services';

// Categories come from the managed categories table, and each subject belongs
// to exactly one category (subjects.category_id). Subject dropdowns must only
// ever offer the subjects of the category currently chosen, otherwise picking
// e.g. "Biblical Books" would show subjects belonging to other categories.
//
// Each subject can have an S1..S6 level or be Unclassified, which is why one
// name may appear in several rows. The dropdown stores just the name, so they
// are collapsed to one option per distinct name.
export const useManagedCategories = () => {
  const [managedCats, setManagedCats] = useState([]);
  const [subjectsByCategory, setSubjectsByCategory] = useState({});

  // Returns the categories it loaded so callers can re-sync a selection
  // against the fresh list (state in the closure would still be stale).
  const reload = useCallback(async () => {
    try {
      const [catsRes, treeRes] = await Promise.all([
        categoryService.categories(),
        categoryService.list()
      ]);
      const cats = catsRes.data.data || [];
      setManagedCats(cats);
      const grouped = {};
      (treeRes.data.data || []).forEach((c) => {
        const byName = {};
        (c.subjects || []).forEach((s) => {
          const key = String(s.name).trim().toLowerCase();
          if (key && !byName[key]) byName[key] = s.name;
        });
        grouped[c.name] = Object.values(byName).sort((a, b) => a.localeCompare(b));
      });
      setSubjectsByCategory(grouped);
      return cats;
    } catch (err) {
      setManagedCats([]);
      setSubjectsByCategory({});
      return [];
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  // Only the subjects belonging to the given category.
  const subjectsFor = useCallback(
    (category) => (category ? subjectsByCategory[category] || [] : []),
    [subjectsByCategory]
  );

  return { managedCats, subjectsByCategory, subjectsFor, reload };
};
