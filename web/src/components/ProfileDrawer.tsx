import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { addAddress, fetchMe, updateMe } from '../api';
import type { DietType, UserProfile } from '../types';

const CITIES = ['Hyderabad', 'Bengaluru', 'Mumbai', 'Delhi', 'Chennai', 'Pune'];
const ALLERGEN_OPTIONS = ['peanuts', 'tree_nuts', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'sesame', 'mustard', 'fish'];

export function ProfileDrawer({
  profile,
  onClose,
  onUpdated,
}: {
  profile: UserProfile;
  onClose: () => void;
  onUpdated: (p: UserProfile) => void;
}) {
  const [name, setName] = useState(profile.name);
  const [city, setCity] = useState(profile.city);
  const [diet, setDiet] = useState<DietType>(profile.diet);
  const [budget, setBudget] = useState(Math.round(profile.defaultBudgetPaise / 100));
  const [allergens, setAllergens] = useState<string[]>(profile.allergens);
  const [newAddr, setNewAddr] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const toggle = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const updated = await updateMe({
        name,
        city,
        diet,
        allergens,
        defaultBudgetInr: Number(budget) || 0,
      });
      if (newAddr.trim()) {
        await addAddress({ label: 'Saved', line1: newAddr.trim(), city, isDefault: true });
        setNewAddr('');
        onUpdated(await fetchMe());
      } else {
        onUpdated(updated);
      }
      setMsg('Profile saved. Guardrails now use your updated preferences.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div className="panel-title">Dietary & Delivery Profile</div>
          <button type="button" className="btn btn-ghost" onClick={onClose}><X size={18} /></button>
        </div>

        {msg && <div className="pill veg" style={{ width: '100%', justifyContent: 'center', marginBottom: 10 }}>{msg}</div>}
        {err && <div className="error-banner" style={{ marginBottom: 10 }}>{err}</div>}

        <form onSubmit={handleSave}>
          <div className="field">
            <label>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>

          <div className="grid-2">
            <div className="field">
              <label>City</label>
              <select value={city} onChange={(e) => setCity(e.target.value)}>
                {CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Default Budget (₹)</label>
              <input
                type="number"
                min={0}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="field">
            <label>Diet Policy (Server-Enforced)</label>
            <select value={diet} onChange={(e) => setDiet(e.target.value as DietType)}>
              <option value="veg">Vegetarian</option>
              <option value="jain">Jain (strict flag required)</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="nonveg">Non-Vegetarian</option>
            </select>
          </div>

          <div className="field">
            <label>Allergen Restrictions</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {ALLERGEN_OPTIONS.map((alg) => (
                <button
                  type="button"
                  key={alg}
                  className="chip"
                  style={
                    allergens.includes(alg)
                      ? { background: 'var(--danger-soft)', borderColor: 'var(--danger)', color: 'var(--danger)' }
                      : undefined
                  }
                  onClick={() => toggle(alg)}
                >
                  {alg.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Add New Default Address (optional)</label>
            <input
              value={newAddr}
              onChange={(e) => setNewAddr(e.target.value)}
              placeholder="e.g. 22 Indiranagar 100ft Rd"
            />
          </div>

          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 12 }}>
            Active address:{' '}
            {profile.addresses[0]
              ? `${profile.addresses[0].label} — ${profile.addresses[0].line1}, ${profile.addresses[0].city}`
              : 'None saved'}
          </div>

          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={saving}>
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </form>
      </div>
    </div>
  );
}
