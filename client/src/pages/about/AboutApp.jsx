import { Link, useNavigate } from 'react-router-dom';
import { TrendingUp, Newspaper, ClipboardList, PenTool, Rocket, Target, Users, Briefcase, Sparkles } from 'lucide-react';
import './AboutApp.css';

export default function AboutApp() {
    const navigate = useNavigate();
    return (
        <div className="about-page">
            <div className="about-page__container">
                {/* Back button — top */}
                <button onClick={() => navigate(-1)} className="about-back-btn about-back-btn--top" style={{ background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit' }}>
                    ← Back
                </button>

                {/* Hero */}
                <header className="about-hero">
                    <div className="about-hero__badge">TradeSphere v2.4 — Free Forever</div>
                    <h1 className="about-hero__title">
                        Your Complete <span className="text-gold">Trading &amp; Investing Workspace</span>
                    </h1>
                    <p className="about-hero__desc">
                        A clean, free all-in-one platform designed for everyday investors, beginners, and active traders 
                        to research companies, practice risk-free, and track real trades with clarity.
                    </p>
                </header>

                {/* Features */}
                <section className="about-section">
                    <h2 className="about-section__title"><Sparkles size={24} style={{ marginRight: '8px', verticalAlign: 'middle' }} /> Key Features</h2>
                    <div className="about-features-grid">
                        <div className="about-feature-card">
                            <div className="about-feature-card__top">
                                <span className="about-feature-card__icon"><TrendingUp size={24} /></span>
                            </div>
                            <h3>Live Market Dashboard</h3>
                            <p>Real-time market overview for NIFTY 50, SENSEX, BANK NIFTY, and your trade performance in one clear view.</p>
                        </div>
                        <div className="about-feature-card">
                            <div className="about-feature-card__top">
                                <span className="about-feature-card__icon"><Users size={24} /></span>
                            </div>
                            <h3>Accounts &amp; Demat Portfolios</h3>
                            <p>Add your own Demat account &amp; capital, or manage portfolios for your brother, family members, or clients.</p>
                        </div>
                        <div className="about-feature-card">
                            <div className="about-feature-card__top">
                                <span className="about-feature-card__icon"><TrendingUp size={24} /></span>
                            </div>
                            <h3>Trade Tracking</h3>
                            <p>Log BUY/SELL trades with entry &amp; exit prices, quantities, and automated profit/loss calculations.</p>
                        </div>
                        <div className="about-feature-card">
                            <div className="about-feature-card__top">
                                <span className="about-feature-card__icon"><Newspaper size={24} /></span>
                            </div>
                            <h3>Market Intelligence</h3>
                            <p>Daily market news, plain-English sentiment insights, and key stock updates curated in one place.</p>
                        </div>
                        <div className="about-feature-card">
                            <div className="about-feature-card__top">
                                <span className="about-feature-card__icon"><ClipboardList size={24} /></span>
                            </div>
                            <h3>Custom Watchlists</h3>
                            <p>Create your own stock lists and follow live market prices without risking a single rupee.</p>
                        </div>
                        <div className="about-feature-card">
                            <div className="about-feature-card__top">
                                <span className="about-feature-card__icon"><PenTool size={24} /></span>
                            </div>
                            <h3>Trading Journal</h3>
                            <p>Write down why you bought or sold a stock and build disciplined investing habits over time.</p>
                        </div>
                    </div>
                </section>

                {/* How to Use */}
                <section className="about-section">
                    <h2 className="about-section__title"><><Rocket size={24} style={{ marginRight: '8px', verticalAlign: 'middle' }} /> How to Use</></h2>
                    <div className="about-steps">
                        <div className="about-step">
                            <div className="about-step__number">1</div>
                            <div>
                                <h4>Create Your Free Account</h4>
                                <p>Sign up, pick your theme &amp; accent color, and jump straight into your workspace.</p>
                            </div>
                        </div>
                        <div className="about-step">
                            <div className="about-step__number">2</div>
                            <div>
                                <h4>Add Your Demat Account</h4>
                                <p>Go to Your Accounts → Add Account. Enter your name, Demat broker (Zerodha, Groww, etc.), and capital.</p>
                            </div>
                        </div>
                        <div className="about-step">
                            <div className="about-step__number">3</div>
                            <div>
                                <h4>Log Your Trades</h4>
                                <p>Open a trade with stock name, direction (Long/Short), entry price, and quantity. Close it when you exit.</p>
                            </div>
                        </div>
                        <div className="about-step">
                            <div className="about-step__number">4</div>
                            <div>
                                <h4>Monitor & Analyze</h4>
                                <p>Your dashboard auto-calculates P&L, win/loss ratios, and shows profitability gauges in real-time.</p>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Built For */}
                <section className="about-section">
                    <h2 className="about-section__title"><><Target size={24} style={{ marginRight: '8px', verticalAlign: 'middle' }} /> Built For</></h2>
                    <div className="about-usecases">
                        <div className="about-usecase">
                            <div className="about-usecase__icon"><TrendingUp size={32} /></div>
                            <div>
                                <h4>Independent Traders</h4>
                                <p>Track your personal trades, monitor your win rate, and journal your strategy evolution.</p>
                            </div>
                        </div>
                        <div className="about-usecase">
                            <div className="about-usecase__icon"><Users size={32} /></div>
                            <div>
                                <h4>Trading Consultants</h4>
                                <p>Manage multiple client portfolios, provide transparent P&L reports, and scale your advisory business.</p>
                            </div>
                        </div>
                        <div className="about-usecase">
                            <div className="about-usecase__icon"><Briefcase size={32} /></div>
                            <div>
                                <h4>Portfolio Managers</h4>
                                <p>Get a bird's eye view of all client capital, aggregate performance, and market-level insights.</p>
                            </div>
                        </div>
                    </div>
                </section>

                {/* Footer / Credits */}
                <footer className="about-footer">
                    <div className="about-footer__divider" />
                    <p className="about-footer__copyright">© 2026 <strong>TradeSphere</strong>. All rights reserved.</p>

                </footer>
            </div>
        </div>
    );
}
