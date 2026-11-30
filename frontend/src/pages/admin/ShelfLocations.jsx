import React, { useEffect, useMemo, useState } from 'react';
import { Edit2, MapPin, Plus, Search, Trash2 } from 'lucide-react';
import { notifications as toast } from '../../utils/notifications';
import AdminLayout from '../../components/layout/AdminLayout';
import Modal from '../../components/common/Modal';
import { shelfLocationService } from '../../services';
import { useNotifications } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';

const emptyForm = { name: '', code: '', description: '', is_active: true };

const AdminShelfLocations = ({ embedded = false }) => {
  const { confirm } = useNotifications();
  const { isSuperAdmin } = useAuth();
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const loadLocations = async () => {
    setLoading(true);
    try {
      const response = await shelfLocationService.list();
      setLocations(response.data?.data || []);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to load shelf locations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadLocations(); }, []);

  const filteredLocations = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return locations;
    return locations.filter((location) =>
      `${location.name} ${location.code} ${location.description || ''} ${isSuperAdmin ? location.owner_admin_name || location.owner_admin_id || '' : ''}`.toLowerCase().includes(query)
    );
  }, [isSuperAdmin, locations, search]);

  const openAdd = () => {
    setForm(emptyForm);
    setModal({ mode: 'add' });
  };

  const openEdit = (location) => {
    setForm({
      name: location.name || '',
      code: location.code || '',
      description: location.description || '',
      is_active: Number(location.is_active) === 1
    });
    setModal({ mode: 'edit', location });
  };

  const saveLocation = async (event) => {
    event.preventDefault();
    if (!form.name.trim() || !form.code.trim()) {
      toast.error('Shelf name and code are required.');
      return;
    }
    setSaving(true);
    const data = {
      name: form.name.trim(),
      code: form.code.trim(),
      description: form.description.trim(),
      is_active: form.is_active
    };
    try {
      if (modal.mode === 'add') {
        await shelfLocationService.create(data);
        toast.success('Shelf location created.');
      } else {
        await shelfLocationService.update(modal.location.id, data);
        toast.success('Shelf location updated.');
      }
      setModal(null);
      await loadLocations();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save shelf location.');
    } finally {
      setSaving(false);
    }
  };

  const deleteLocation = async (location) => {
    if (Number(location.assigned_book_count) > 0) {
      toast.error('Reassign the books using this shelf before deleting it.');
      return;
    }
    if (!(await confirm({
      title: 'Delete shelf location?',
      message: `Permanently delete shelf "${location.name}" (${location.code})?`,
      confirmText: 'Delete location',
      tone: 'destructive'
    }))) return;
    try {
      await shelfLocationService.remove(location.id);
      toast.success('Shelf location deleted.');
      await loadLocations();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete shelf location.');
    }
  };

  const content = (
    <div className="space-y-6">
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-3xl font-bold text-[#3f6115] sm:text-4xl">Shelf Locations</h1>
          <p className="mt-1 text-sm text-[#3f6115]/80">Manage the library locations available when assigning books.</p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-700"
        >
          <Plus className="h-4 w-4" /> Add Shelf Location
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by shelf name or code..."
              aria-label="Search shelf locations"
              className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-[#8DC640] focus:outline-none focus:ring-2 focus:ring-[#8DC640]/30"
            />
          </div>
          <p className="text-sm text-gray-500">{filteredLocations.length} location{filteredLocations.length === 1 ? '' : 's'}</p>
        </div>

        {loading ? (
          <div role="status" className="py-12 text-center text-sm text-gray-500">Loading shelf locations...</div>
        ) : filteredLocations.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <MapPin className="mx-auto h-8 w-8 text-gray-300" />
            <p className="mt-3 font-medium text-gray-700">{search ? 'No matching shelf locations.' : 'No shelf locations yet.'}</p>
            <p className="mt-1 text-sm text-gray-500">{search ? 'Try another name or code.' : 'Create a shelf location to make it available in the book form.'}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">Shelf Name</th>
                  <th className="px-5 py-3 font-semibold">Shelf Code</th>
                  <th className="px-5 py-3 font-semibold">Description</th>
                  {isSuperAdmin && <th className="px-5 py-3 font-semibold">Owner</th>}
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Assigned Books</th>
                  <th className="px-5 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredLocations.map((location) => {
                  const assigned = Number(location.assigned_book_count) || 0;
                  return (
                    <tr key={location.id} className="hover:bg-gray-50/70">
                      <td className="px-5 py-4 font-medium text-gray-900">{location.name}</td>
                      <td className="px-5 py-4"><span className="rounded bg-gray-100 px-2 py-1 font-mono text-xs text-gray-700">{location.code}</span></td>
                      <td className="max-w-xs truncate px-5 py-4 text-gray-600">{location.description || '—'}</td>
                      {isSuperAdmin && (
                        <td className="px-5 py-4 text-gray-600">
                          {location.owner_admin_name || (location.owner_admin_id ? `Admin #${location.owner_admin_id}` : 'Unassigned historical record')}
                        </td>
                      )}
                      <td className="px-5 py-4">
                        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${Number(location.is_active) === 1 ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                          {Number(location.is_active) === 1 ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-gray-600">{assigned}</td>
                      <td className="px-5 py-4">
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(location)}
                            aria-label={`Edit ${location.name}`}
                            className="rounded-lg p-2 text-gray-500 hover:bg-green-50 hover:text-green-700"
                          >
                            <Edit2 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteLocation(location)}
                            disabled={assigned > 0}
                            title={assigned > 0 ? 'Reassign books before deleting this location.' : 'Delete shelf location'}
                            aria-label={`Delete ${location.name}`}
                            className="rounded-lg p-2 text-gray-500 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        {assigned > 0 && <p className="mt-1 text-right text-xs text-gray-400">Reassign books before deleting</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={Boolean(modal)}
        onClose={() => !saving && setModal(null)}
        title={modal?.mode === 'edit' ? 'Edit Shelf Location' : 'Add Shelf Location'}
        size="md"
      >
        <form onSubmit={saveLocation} className="space-y-4">
          <div>
            <label htmlFor="shelf-name" className="mb-1 block text-sm font-medium text-gray-700">Shelf Name *</label>
            <input
              id="shelf-name"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              maxLength={100}
              required
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-[#8DC640] focus:outline-none focus:ring-2 focus:ring-[#8DC640]/30"
            />
          </div>
          <div>
            <label htmlFor="shelf-code" className="mb-1 block text-sm font-medium text-gray-700">Shelf Code *</label>
            <input
              id="shelf-code"
              value={form.code}
              onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })}
              maxLength={50}
              required
              placeholder="e.g. A-01"
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm font-mono focus:border-[#8DC640] focus:outline-none focus:ring-2 focus:ring-[#8DC640]/30"
            />
          </div>
          <div>
            <label htmlFor="shelf-description" className="mb-1 block text-sm font-medium text-gray-700">Description</label>
            <textarea
              id="shelf-description"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              maxLength={255}
              rows={3}
              className="w-full resize-none rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-[#8DC640] focus:outline-none focus:ring-2 focus:ring-[#8DC640]/30"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
              className="h-4 w-4 rounded border-gray-300 text-green-700 focus:ring-green-600"
            />
            Active — available for new book assignments
          </label>
          <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
            <button type="button" onClick={() => setModal(null)} disabled={saving} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
              {saving ? 'Saving...' : modal?.mode === 'edit' ? 'Save Changes' : 'Create Location'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );

  return embedded ? content : <AdminLayout>{content}</AdminLayout>;
};

export default AdminShelfLocations;
