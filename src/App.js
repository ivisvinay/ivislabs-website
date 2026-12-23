import React, { useEffect, useState, lazy, Suspense } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  useLocation,
  Navigate,
} from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import ChatWidget from "./components/ChatWidget";
import ScrollToTop from "./components/ScrollToTop";
import Loader from "./components/Loader";
import ExternalRedirect from "./components/ExternalRedirect";

// Pages
import Home from "./pages/Home";
import Contact from "./pages/Contact";
import Services from "./pages/Services";
import Products from "./pages/Products";
import About from "./pages/About";
import Blog from "./pages/Blog";
import CaseStudies from "./pages/CaseStudies";

// Admin console (and its PDF libraries) are only loaded when /admin is visited,
// keeping the public bundle small.
const Admin = lazy(() => import("./pages/Admin"));
const InternPortal = lazy(() => import("./pages/interns/InternPortal"));
const CampusPortal = lazy(() => import("./pages/campus/CampusPortal"));

// ✅ Auto-scroll helper component
const ScrollToTopOnNavigation = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
};

// /campus/... was the portal's first address; send it to /careers/...
const CampusRedirect = () => {
  const { pathname, search } = useLocation();
  return <Navigate to={pathname.replace(/^\/campus/, "/careers") + search} replace />;
};

// Inner shell so we can read the current route and hide the public
// chrome (navbar, footer, chat) on the standalone /admin console.
const AppShell = () => {
  const { pathname } = useLocation();
  // The admin console and intern portal are standalone apps without the
  // public navbar/footer/chat widget.
  const isAdmin = pathname.startsWith("/admin") || pathname.startsWith("/interns") || pathname.startsWith("/careers") || pathname.startsWith("/campus");

  return (
    <div className="App min-h-screen bg-white">
      <ScrollToTopOnNavigation />
      {!isAdmin && <Navbar />}
      <AnimatePresence mode="wait">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/about" element={<About />} />
          <Route path="/services" element={<Services />} />
          <Route path="/products" element={<Products />} />
          <Route
            path="/academy"
            element={<ExternalRedirect to="https://academy.pulseai.school" />}
          />
          <Route
            path="/edtech"
            element={<ExternalRedirect to="https://pulseai.school" />}
          />
          <Route path="/blog" element={<Blog />} />
          {/* {/<Route path="/blog/:id" element={<BlogPost />} />/} */}
          <Route path="/case-studies" element={<CaseStudies />} />
          <Route path="/contact" element={<Contact />} />
          <Route
            path="/admin"
            element={
              <Suspense fallback={<div style={{ padding: 40 }}>Loading…</div>}>
                <Admin />
              </Suspense>
            }
          />
          <Route
            path="/careers/*"
            element={
              <Suspense fallback={<div style={{ padding: 40 }}>Loading…</div>}>
                <CampusPortal />
              </Suspense>
            }
          />
          {/* Old portal address: keep earlier links and emails working. */}
          <Route path="/campus/*" element={<CampusRedirect />} />
          <Route
            path="/interns/*"
            element={
              <Suspense fallback={<div style={{ padding: 40 }}>Loading…</div>}>
                <InternPortal />
              </Suspense>
            }
          />
        </Routes>
      </AnimatePresence>
      {!isAdmin && <Footer />}
      {!isAdmin && <ChatWidget />}
      {!isAdmin && <ScrollToTop />}
    </div>
  );
};

function App() {
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Simulate loading
    setTimeout(() => {
      setLoading(false);
    }, 2000);
  }, []);

  if (loading) {
    return <Loader />;
  }

  return (
    <Router>
      <AppShell />
    </Router>
  );
}

export default App;
