import React, { useEffect, useMemo, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { educationService } from '../../services';

const EbookEducationFields = ({
  educationalCategoryId,
  secondaryClassId,
  vocationalLevelId,
  onEducationCategoryChange,
  onClassChange
}) => {
  const [categories, setCategories] = useState([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoryError, setCategoryError] = useState('');
  const [classes, setClasses] = useState([]);
  const [classesLoading, setClassesLoading] = useState(false);
  const [classError, setClassError] = useState('');

  useEffect(() => {
    let active = true;
    educationService.listEducationalCategories()
      .then((response) => {
        if (active) setCategories(response.data?.data || []);
      })
      .catch(() => {
        if (active) setCategoryError('Unable to load education categories.');
      })
      .finally(() => {
        if (active) setCategoriesLoading(false);
      });
    return () => { active = false; };
  }, []);

  const selectedCategory = useMemo(
    () => categories.find((category) => String(category.id) === String(educationalCategoryId)),
    [categories, educationalCategoryId]
  );

  useEffect(() => {
    let active = true;
    setClasses([]);
    setClassError('');

    if (!educationalCategoryId || categoriesLoading || categoryError) {
      setClassesLoading(false);
      return () => { active = false; };
    }

    if (!selectedCategory) {
      setClassError('The selected education category is unavailable.');
      setClassesLoading(false);
      return () => { active = false; };
    }

    setClassesLoading(true);
    const params = { educational_category_id: educationalCategoryId };
    const request = selectedCategory.pathway === 'VOCATIONAL'
      ? educationService.listVocationalLevels(params)
      : educationService.listSecondaryClasses(params);

    request
      .then((response) => {
        if (active) setClasses(response.data?.data || []);
      })
      .catch(() => {
        if (active) setClassError('Unable to load classes for this category.');
      })
      .finally(() => {
        if (active) setClassesLoading(false);
      });

    return () => { active = false; };
  }, [educationalCategoryId, selectedCategory, categoriesLoading, categoryError]);

  const selectedClassId = selectedCategory?.pathway === 'VOCATIONAL'
    ? vocationalLevelId
    : secondaryClassId;
  const classOptions = classes.filter(
    (item) => String(item.educational_category_id) === String(educationalCategoryId)
  );
  const labelClass = 'block text-xs font-semibold text-gray-600 mb-1';
  const inputClass = 'w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed';

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:col-span-2">
      <div>
        <label className={labelClass} htmlFor="ebook-education-category">Education Category</label>
        <select
          id="ebook-education-category"
          value={educationalCategoryId || ''}
          onChange={(event) => onEducationCategoryChange(event.target.value)}
          disabled={categoriesLoading || Boolean(categoryError)}
          className={inputClass}
        >
          <option value="">
            {categoriesLoading ? 'Loading education categories…' : 'Select education category'}
          </option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
        {categoryError && <p role="alert" className="mt-1 text-xs text-red-600">{categoryError}</p>}
      </div>

      <div>
        <label className={labelClass} htmlFor="ebook-class">Class</label>
        <div className="relative">
          <select
            id="ebook-class"
            value={selectedClassId || ''}
            onChange={(event) => {
              const selectedClass = classOptions.find(
                (item) => String(item.id) === event.target.value
              );
              if (!selectedClass) {
                onClassChange({ secondary_class_id: '', vocational_level_id: '' });
                return;
              }
              onClassChange(selectedCategory.pathway === 'VOCATIONAL'
                ? { secondary_class_id: '', vocational_level_id: String(selectedClass.id) }
                : { secondary_class_id: String(selectedClass.id), vocational_level_id: '' });
            }}
            disabled={!educationalCategoryId || categoriesLoading || classesLoading || Boolean(classError) || classOptions.length === 0}
            className={inputClass}
          >
            <option value="">
              {!educationalCategoryId
                ? 'Select an education category first'
                : classesLoading
                  ? 'Loading classes…'
                  : classOptions.length === 0 && !classError
                    ? 'No classes available for this category.'
                    : 'Select class'}
            </option>
            {classOptions.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
          {classesLoading && (
            <LoaderCircle className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-gray-500" aria-hidden="true" />
          )}
        </div>
        {classError && <p role="alert" className="mt-1 text-xs text-red-600">{classError}</p>}
        {educationalCategoryId && !classesLoading && !classError && classOptions.length === 0 && (
          <p className="mt-1 text-xs text-gray-500">No classes available for this category.</p>
        )}
      </div>
    </div>
  );
};

export default EbookEducationFields;
