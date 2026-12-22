import { Sparkles } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { login, setStoredToken, signup } from '../api';
import type { DietType, UserProfile } from '../types';

const CITIES = ['Hyderabad', 'Bengaluru', 'Mumbai', 'Delhi', 'Chennai', 'Pune'];
const COMMON_ALLERGENS = ['peanuts', 'tree_nuts', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'sesame'];

export function AuthModal({ onAuthenticated }: { onAuthenticated: (profile: UserProfile) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('Hyderabad');
  const [diet, setDiet] = useState<DietType>('veg');
  const [budget, setBudget] = useState(500);
  const [addressLine1, setAddressLine1] = useState('42 Jubilee Hills Road');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const toggleAllergen = (item: string) => {
    setAllergens((prev) => (prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await login(email, password);
        setStoredToken(res.token);
        onAuthenticated(res.profile);
      } else {
        const res = await signup({
          name,
          email,
          password,
          city,
          diet,
          allergens,
          defaultBudgetInr: Number(budget) || 500,
          address: addressLine1.trim() ? { label: 'Home', line1: addressLine1.trim() } : undefined,
        });
        setStoredToken(res.token);
        onAuthenticated(res.profile);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div className="brand-mark">
            <Sparkles size={20} />
          </div>
          <div>
            <div className="brand-title" style={{ fontSize: '1.35rem' }}>Twiggy Genie</div>
            <div className="brand-sub">Order food over MCP with hard dietary & safety guardrails</div>
          </div>
        </div>

        <div className="grid-2" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className={`btn ${mode === 'signup' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setMode('signup')}
          >
            Create Account
          </button>
          <button
            type="button"
            className={`btn ${mode === 'login' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setMode('login')}
          >
            Sign In
          </button>
        </div>

        {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}

        <form onSubmit={handleSubmit}>
          {mode === 'signup' && (
            <div className="field">
              <label>Full Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Aarav Sharma" />
            </div>
          )}

          <div className="field">
            <label>Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="you@example.com"
            />
          </div>

          <div className="field">
            <label>Password {mode === 'signup' && '(min 8 chars)'}</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === 'signup' ? 8 : 1}
              placeholder="••••••••"
            />
          </div>

          {mode === 'signup' && (
            <>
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
                <label>Diet Preference</label>
                <select value={diet} onChange={(e) => setDiet(e.target.value as DietType)}>
                  <option value="veg">Vegetarian (no meat/fish/egg)</option>
                  <option value="jain">Jain (strict Jain-friendly flag)</option>
                  <option value="eggetarian">Eggetarian (veg + egg)</option>
                  <option value="nonveg">Non-Vegetarian</option>
                </select>
              </div>

              <div className="field">
                <label>Allergens to Exclude</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {COMMON_ALLERGENS.map((alg) => (
                    <button
                      type="button"
                      key={alg}
                      className={`chip ${allergens.includes(alg) ? 'active' : ''}`}
                      style={
                        allergens.includes(alg)
                          ? { background: 'var(--danger-soft)', borderColor: 'var(--danger)', color: 'var(--danger)' }
                          : undefined
                      }
                      onClick={() => toggleAllergen(alg)}
                    >
                      {alg.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Delivery Address</label>
                <input
                  value={addressLine1}
                  onChange={(e) => setAddressLine1(e.target.value)}
                  placeholder="House no., Street, Area"
                />
              </div>
            </>
          )}

          <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '11px' }} disabled={loading}>
            {loading ? 'Please wait...' : mode === 'signup' ? 'Create Account & Start Ordering' : 'Sign In to Genie'}
          </button>
        </form>
      </div>
    </div>
  );
}
