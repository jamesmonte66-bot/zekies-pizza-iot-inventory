
import { useState } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import {
  Eye,
  EyeOff,
  Lock,
  Mail,
  ArrowRight,
} from "lucide-react";

import { auth } from "../firebase";
import "./Login.css";

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (loading) return;

    if (!email.trim() || !password) {
      setError("Please enter your email and password.");
      return;
    }

    try {
      setLoading(true);
      setError("");

      await signInWithEmailAndPassword(
        auth,
        email.trim().toLowerCase(),
        password
      );

      // App.jsx handles profile validation,
      // account status, user roles,
      // dashboard redirection, and monitoring.
    } catch (firebaseError) {
      console.error("Login error:", firebaseError);

      const invalidCredentials = [
        "auth/invalid-credential",
        "auth/user-not-found",
        "auth/wrong-password",
        "auth/invalid-email",
      ];

      if (invalidCredentials.includes(firebaseError.code)) {
        setError("Incorrect email or password.");
      } else if (
        firebaseError.code === "auth/too-many-requests"
      ) {
        setError(
          "Too many login attempts. Please try again later."
        );
      } else if (
        firebaseError.code === "auth/network-request-failed"
      ) {
        setError(
          "Network error. Please check your internet connection."
        );
      } else {
        setError("Login failed. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="login-page">

      {/* Real Pizza Background */}
      <div
        className="pizza-background"
        aria-hidden="true"
      />

      {/* Decorative Background Glow */}
      <div
        className="login-glow login-glow-one"
        aria-hidden="true"
      />

      <div
        className="login-glow login-glow-two"
        aria-hidden="true"
      />

      {/* Left Side: Client Branding */}
      <section className="login-side">

        {/* Small Logo in Top-Left Corner */}
        <div className="corner-logo-wrap">
          <img
            src="/zekies-logo.jpg"
            alt="Zekie's Pizza Logo"
            className="corner-logo"
          />
        </div>

        {/* Centered Client Store Name */}
        <div className="store-name-center">

          <span className="store-welcome">
            WELCOME TO
          </span>

          <h1 className="store-name">
            Zekie's Pizza
          </h1>

          <div
            className="store-divider"
            aria-hidden="true"
          />

          <p className="store-system-name">
            IoT-Based Inventory
            <br />
            Management System
          </p>

        </div>

      </section>

      {/* Right Side: Login Form */}
      <section className="login-form-section">

        <form
          className="login-card"
          onSubmit={handleSubmit}
          aria-busy={loading}
        >

          <div className="card-top-line" />

          {/* Login Heading */}
          <div className="login-heading">

            <div className="heading-icon">
              <Lock size={21} aria-hidden="true" />
            </div>

            <h2>Welcome back</h2>

            <p className="login-subtitle">
              Sign in to access your inventory dashboard.
            </p>

          </div>

          {/* Error Message */}
          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}

          {/* Email Address */}
          <label htmlFor="login-email">

            <span>Email address</span>

            <div className="login-input">

              <Mail
                size={19}
                className="input-icon"
                aria-hidden="true"
              />

              <input
                id="login-email"
                type="email"
                placeholder="Enter your email address"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);

                  if (error) setError("");
                }}
                autoComplete="email"
                required
                disabled={loading}
              />

            </div>

          </label>

          {/* Password */}
          <label htmlFor="login-password">

            <span>Password</span>

            <div className="login-input">

              <Lock
                size={19}
                className="input-icon"
                aria-hidden="true"
              />

              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                placeholder="Enter your password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);

                  if (error) setError("");
                }}
                autoComplete="current-password"
                required
                disabled={loading}
              />

              <button
                type="button"
                className="password-toggle"
                onClick={() =>
                  setShowPassword((current) => !current)
                }
                disabled={loading}
                aria-label={
                  showPassword
                    ? "Hide password"
                    : "Show password"
                }
                aria-pressed={showPassword}
              >
                {showPassword ? (
                  <EyeOff size={19} />
                ) : (
                  <Eye size={19} />
                )}
              </button>

            </div>

          </label>

          {/* Sign In Button */}
          <button
            className="login-button"
            type="submit"
            disabled={loading}
          >

            {loading && (
              <span
                className="login-spinner"
                aria-hidden="true"
              />
            )}

            <span>
              {loading ? "Signing in..." : "Sign In"}
            </span>

            {!loading && <ArrowRight size={19} />}

          </button>

          {/* Security Indicator */}
          <div className="login-security">

            <span className="security-line" />

            <span className="security-icon">
              <Lock size={13} aria-hidden="true" />
            </span>

            <span>Secure system access</span>

            <span className="security-line" />

          </div>

        </form>

        {/* Page Footer */}
        <p className="login-footer">
          Zekie's Pizza
          <span>•</span>
          Inventory Management System
        </p>

      </section>

    </main>
  );
}

export default Login;
