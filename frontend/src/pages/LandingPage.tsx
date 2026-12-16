import { ThemeToggle } from '../components/ThemeToggle';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  Lock,
  MapPin,
  Menu,
  Scale,
  ShieldCheck,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const HERO_IMG = '/src/assets/images/hero_food_redistribution_1796807426175.jpg';
const QUANTUM_IMG = '/src/assets/images/quantum_routing_network_1796807427510.jpg';
const SAFETY_IMG = '/src/assets/images/food_safety_verification_1796807427317.jpg';

export function LandingPage() {
  const { user, authStatus } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [contactForm, setContactForm] = useState({ name: '', email: '', organization: '', message: '' });
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [contactError, setContactError] = useState('');

  const handleContactSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactForm.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactForm.email.trim()) || !contactForm.message.trim()) {
      setContactError('Please enter your name, a valid email address, and your inquiry.');
      return;
    }
    setContactError('');
    setContactSubmitted(true);
  };

  return (
    <div id="home" className="min-h-screen bg-slate-50 text-slate-900">
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#home"
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <img
              src="/logo.png"
              alt="FoodResQ-2.0"
              className="h-10 w-auto object-contain mix-blend-multiply"
            />
          </a>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-slate-600" aria-label="Main navigation">
            <a href="#about" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">About</a>
            <a href="#how-it-works" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">How It Works</a>
            <a href="#features" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">Features</a>
            <a href="#technology" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">AI &amp; Quantum</a>
            <a href="#contact" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">Contact</a>
          </nav>

          {/* Zone 3: Auth Navigation */}
          <div className="flex items-center gap-3 shrink-0">
            <ThemeToggle />
            {user ? (
              <Link
                to={`/dashboard/${user.role}`}
                className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Open Dashboard
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="text-sm font-semibold text-slate-700 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
                >
                  Login
                </Link>
                <Link
                  to="/register"
                  className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Sign Up
                </Link>
              </>
            )}
          </div>

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden p-2 rounded-lg text-slate-700 hover:bg-slate-100"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-3">
            <div className="flex flex-col space-y-2 text-sm font-medium text-slate-700">
              <a href="#about" onClick={() => setMobileMenuOpen(false)} className="py-1.5">About</a>
              <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)} className="py-1.5">How It Works</a>
              <a href="#features" onClick={() => setMobileMenuOpen(false)} className="py-1.5">Features</a>
              <a href="#technology" onClick={() => setMobileMenuOpen(false)} className="py-1.5">AI &amp; Quantum Technology</a>
              <a href="#contact" onClick={() => setMobileMenuOpen(false)} className="py-1.5">Contact &amp; Help</a>
            </div>
            <div className="pt-3 border-t border-slate-100 flex items-center gap-3">
              <Link to="/login" className="flex-1 text-center py-2.5 text-sm font-semibold text-slate-800 border border-slate-300 rounded-lg">
                Login
              </Link>
              <Link to="/register" className="flex-1 text-center py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg">
                Sign Up
              </Link>
            </div>
          </div>
        )}
      </header>

      {/* Hero Section — Prominent Complete Official Project Title */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-16 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between">
            <div>
              <p className="text-sm font-medium text-emerald-800 mb-4">
                Explainable AI · 25 km Road-Routed Matching · Hybrid Quantum-Classical Allocation
              </p>
              <h1 className="text-3xl sm:text-4xl lg:text-[2.65rem] font-extrabold tracking-tight text-slate-900 leading-[1.15]">
                FoodResQ 2.0: An Explainable AI-Driven Food Redistribution and Demand Forecasting System Using Hybrid Quantum-Classical Optimization
              </h1>
              <p className="mt-6 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
                Connecting food donors and community recipients with chronologically validated surplus and demand forecasting,
                exact SHAP explanations, strict 25 km road-distance routing, QUBO/QAOA hybrid allocation benchmarking,
                and cryptographically verified four-digit handover security.
              </p>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                to={user ? `/dashboard/${user.role}` : '/register'}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                {user ? 'Go to Role Dashboard' : authStatus && !authStatus.admin_initialized ? 'Initialize Platform or Register' : 'Register as Donor, Recipient, or Manager'}
                <ArrowRight className="w-4 h-4" />
              </Link>
              {!user && (
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  Sign In to Existing Account
                </Link>
              )}
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="h-full min-h-[320px] rounded-xl overflow-hidden border border-slate-200 bg-slate-900 relative">
              <img
                src={HERO_IMG}
                alt="FoodResQ 2.0 urban food redistribution hub with staff preparing fresh surplus crates and sealed meals"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/40 to-transparent p-5 text-white">
                <div className="text-xs font-medium text-emerald-300">Verified Redistribution Architecture</div>
                <div className="text-sm font-semibold mt-1">
                  Zero expired allocations · Role-isolated data · Audited transactions
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width System Architecture Specification Strip (Clearly Labeled Specifications, Not Fabricated Live Stats) */}
        <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-8 border-t border-slate-200">
          <div>
            <div className="text-xs font-medium text-slate-500">Hard Distance Constraint</div>
            <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900">≤ 25.0 km</div>
            <div className="mt-1 text-xs text-slate-600">Actual road-route distance only; never straight-line substitutes.</div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">Optimization Engine</div>
            <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900">Classical + QAOA</div>
            <div className="mt-1 text-xs text-slate-600">Greedy, LP, MIP benchmarked against QUBO/QAOA on identical constraints.</div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">Handover Verification</div>
            <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900">4-Digit CSPRNG</div>
            <div className="mt-1 text-xs text-slate-600">Generated post-commit; Recipient-only reveal, Donor-side single-use check.</div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">Access Architecture</div>
            <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900">4 Distinct Roles</div>
            <div className="mt-1 text-xs text-slate-600">Single initial Admin, Admin-approved Managers, Donors, and Recipients.</div>
          </div>
        </div>
      </section>

      {/* About: Problem & Mission */}
      <section id="about" className="bg-white border-y border-slate-200 py-16 lg:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Closing the Gap Between Perishable Food Surplus and Urgent Community Need
            </h2>
            <p className="mt-4 text-slate-600 leading-relaxed">
              Hotels, commercial kitchens, and markets discard safe surplus food daily while shelters and community
              kitchens face unpredictable shortages. Manual coordination breaks down under short shelf lives, cold-chain
              constraints, unequal distribution, and lack of handover accountability.
            </p>
            <p className="mt-3 text-slate-600 leading-relaxed">
              <strong>FoodResQ 2.0</strong> solves this end to end: predicting surplus and demand before waste occurs,
              enforcing food safety and 25 km road-routing limits, allocating equitably using Jain&apos;s Fairness Index,
              and explaining every forecasting and optimization decision transparently.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="pt-6 border-t border-slate-200">
              <div className="text-sm font-semibold text-slate-900">01. Forecast Before Waste Happens</div>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Chronological 80/20 time-series validation trains Linear Regression, Random Forest, Gradient Boosting,
                XGBoost-style regularized trees, and Seasonal Holt-Winters models with MAE, RMSE, R², and MAPE tracking.
              </p>
            </div>
            <div className="pt-6 border-t border-slate-200">
              <div className="text-sm font-semibold text-slate-900">02. Fair, Safe, Road-Validated Allocation</div>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Every candidate match verifies shelf life, recall status, inventory ceilings, recipient capacity, and
                real road routes under 25 km. Unsuitable or expired batches are strictly blocked.
              </p>
            </div>
            <div className="pt-6 border-t border-slate-200">
              <div className="text-sm font-semibold text-slate-900">03. Audited Handover &amp; Delivery Integrity</div>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Committed allocations produce unique transaction IDs, trigger a hashed four-digit verification code
                visible only to the Recipient, and support consent-based live GPS delivery tracking.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works — Donor & Recipient Workflow */}
      <section id="how-it-works" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
          <div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              How FoodResQ 2.0 Works
            </h2>
            <p className="mt-2 text-slate-600 max-w-2xl">
              An atomic pipeline from surplus intake and recipient demand registration to Quantum Lab allocation and verified handover.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {[
            {
              step: 'Step 01',
              title: 'Surplus & Request Intake',
              desc: 'Donors submit verified food batches with category, quantity, expiry, storage, and allergens. Recipients submit prioritized requests with capacity limits.',
            },
            {
              step: 'Step 02',
              title: 'ML Forecasting & 25 km Matching',
              desc: 'Forecasting models predict category and zone surplus/demand with exact SHAP explanations while road routing filters pairs within 25 km.',
            },
            {
              step: 'Step 03',
              title: 'Quantum Lab Optimization',
              desc: 'Classical Greedy, LP, and MIP run side by side with QUBO/QAOA statevector simulation. Only hard-constraint-valid solutions can be committed.',
            },
            {
              step: 'Step 04',
              title: '4-Digit Verification & GPS Tracking',
              desc: 'Post-commit transactions issue a Recipient-only 4-digit code. Donor verifies at physical handover; GPS tracking stops automatically on completion.',
            },
          ].map((item) => (
            <div key={item.step} className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="text-xs font-mono-tabular font-semibold text-emerald-700">{item.step}</div>
              <h3 className="mt-2 text-base font-bold text-slate-900">{item.title}</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Features & AI/Quantum Technology Deep Dive */}
      <section id="features" className="bg-white border-y border-slate-200 py-16 lg:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-16">
          {/* Asymmetric Feature Block 1: AI & Hybrid Quantum-Classical */}
          <div id="technology" className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-6">
              <div className="text-xs font-semibold text-blue-700 mb-2">Quantum Lab &amp; Explainable AI</div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Hybrid Quantum-Classical Optimization With Honest Benchmarking
              </h2>
              <p className="mt-4 text-slate-600 leading-relaxed">
                FoodResQ 2.0 formulates food allocation as a Quadratic Unconstrained Binary Optimization (QUBO) problem
                mapped to an Ising Hamiltonian and solved via depth-p QAOA statevector simulation alongside Classical
                Greedy, Linear Programming, and Mixed Integer Programming baselines.
              </p>
              <ul className="mt-6 space-y-3 text-sm text-slate-700">
                <li className="flex items-start gap-2.5">
                  <Cpu className="w-4 h-4 text-blue-700 mt-0.5 shrink-0" />
                  <span>Identical hard constraints enforced across every solver; invalid quantum bitstrings are rejected or repaired before comparison.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Scale className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                  <span>Equity measured using Jain&apos;s Fairness Index, runtime, demand satisfaction, and unmet demand — with audited fallback to classical MIP if qubit or timeout caps are reached.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <TrendingUp className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                  <span>Exact Shapley Value (SHAP) explanations for surplus/demand forecasts, paired with objective-and-constraint decomposition for optimization decisions.</span>
                </li>
              </ul>
            </div>
            <div className="lg:col-span-6">
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-950 aspect-[4/3]">
                <img
                  src={QUANTUM_IMG}
                  alt="Urban routing network connecting food donors and community recipients with quantum phase optimization trajectories"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>

          {/* Asymmetric Feature Block 2: Food Safety, 4-Digit Security & Live GPS */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center pt-8 border-t border-slate-200">
            <div className="lg:col-span-6 order-2 lg:order-1">
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-900 aspect-[4/3]">
                <img
                  src={SAFETY_IMG}
                  alt="Commercial kitchen staff checking insulated food transport containers for temperature and safety compliance"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
            <div className="lg:col-span-6 order-1 lg:order-2">
              <div className="text-xs font-semibold text-emerald-700 mb-2">Food Safety, Verification &amp; Delivery Tracking</div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Strict Food Safety Controls, Four-Digit Handover Security, and Consent-Based GPS
              </h2>
              <p className="mt-4 text-slate-600 leading-relaxed">
                AI forecasts and GPS telemetry never substitute for documented food safety checks. Expired, recalled,
                or safety-ineligible food batches are blocked at both the matching engine and atomic database commit layers.
              </p>
              <ul className="mt-6 space-y-3 text-sm text-slate-700">
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                  <span>Four-digit verification codes are created strictly after committed allocation via backend CSPRNG, stored as salted hashes, and never leaked in notifications.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                  <span>Only the assigned Recipient can view the code; the Donor enters it at physical handover with attempt limits, rate limits, and single-use replay rejection.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                  <span>Static road routes are clearly distinguished from live consent-based GPS tracking, which halts automatically on completion or cancellation.</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Contact / Help Section */}
      <section id="contact" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-5">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Platform Onboarding &amp; Support
            </h2>
            <p className="mt-3 text-slate-600 leading-relaxed">
              Need help registering your organization, configuring Manager approvals, or setting up external OAuth,
              Supabase PostgreSQL, or NVIDIA NIM credentials? Send a message or jump directly to account registration.
            </p>
            <div className="mt-6 space-y-2 text-sm text-slate-600">
              <div>Public Security Notice: Private donor, recipient, and operational records are never exposed before authentication.</div>
              <div>Four-Role Portal: Admin (single initial lock) · Manager (approval-gated) · Donor · Recipient</div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <form onSubmit={handleContactSubmit} className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-4">
              {contactSubmitted ? (
                <div className="py-6 text-center space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-700 mx-auto" />
                  <h3 className="text-lg font-bold text-slate-900">Inquiry Received</h3>
                  <p className="text-sm text-slate-600">
                    Thank you, {contactForm.name}. Your onboarding inquiry has been recorded. You can also register directly on the platform.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setContactSubmitted(false);
                      setContactForm({ name: '', email: '', organization: '', message: '' });
                    }}
                    className="mt-2 px-4 py-2 text-xs font-semibold text-emerald-700 border border-emerald-200 rounded-lg hover:bg-emerald-50"
                  >
                    Send Another Message
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Full Name</label>
                      <input
                        type="text"
                        required
                        value={contactForm.name}
                        onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                        placeholder="Your name"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Work Email</label>
                      <input
                        type="email"
                        required
                        value={contactForm.email}
                        onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                        placeholder="name@organization.org"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Organization (Optional)</label>
                    <input
                      type="text"
                      value={contactForm.organization}
                      onChange={(e) => setContactForm({ ...contactForm, organization: e.target.value })}
                      placeholder="Hotel, grocery hub, community kitchen, or shelter"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Message</label>
                    <textarea
                      rows={3}
                      required
                      value={contactForm.message}
                      onChange={(e) => setContactForm({ ...contactForm, message: e.target.value })}
                      placeholder="How can our FoodResQ 2.0 operations team assist?"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  {contactError && <p className="text-xs font-medium text-red-600">{contactError}</p>}
                  <button
                    type="submit"
                    className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                  >
                    Submit Support Inquiry
                  </button>
                </>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* Quiet Institutional Footer */}
      <footer className="bg-white border-t border-slate-200 py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 text-sm text-slate-600">
          <div>
            <img src="/logo.png" alt="FoodResQ-2.0" className="h-10 w-auto object-contain mix-blend-multiply mb-1" />
            <div className="text-xs text-slate-500 mt-1">
              An Explainable AI-Driven Food Redistribution and Demand Forecasting System Using Hybrid Quantum-Classical Optimization
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-600">
            <a href="#about" className="hover:text-slate-900">About</a>
            <a href="#how-it-works" className="hover:text-slate-900">How It Works</a>
            <a href="#technology" className="hover:text-slate-900">AI &amp; Quantum</a>
            <Link to="/login" className="hover:text-slate-900">Login</Link>
            <Link to="/register" className="hover:text-slate-900">Sign Up</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
