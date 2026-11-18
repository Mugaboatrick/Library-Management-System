import React from 'react';
import AdminLayout from '../../components/layout/AdminLayout';
import { useNavigate, useSearchParams } from 'react-router-dom';
import AddBookForm from '../../components/admin/AddBookForm';

const AdminAddBook = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const prefillTitle = searchParams.get('title') || '';
  const prefillAuthor = searchParams.get('author') || '';

  return (
    <AdminLayout>
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-[#3f6115]">Add New Book</h1>
            <p className="text-sm text-[#3f6115]/80">Create a new hard-copy book record.</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/admin/books')}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Back to Book Inventory
          </button>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <AddBookForm
            onSave={() => navigate('/admin/books')}
            onCancel={() => navigate('/admin/books')}
            prefillTitle={prefillTitle}
            prefillAuthor={prefillAuthor}
          />
        </div>
      </div>
    </AdminLayout>
  );
};

export default AdminAddBook;
