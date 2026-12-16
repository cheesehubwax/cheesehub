import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { CartDrawer } from "@/components/drops/CartDrawer";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { CartProvider } from "@/context/CartContext";
import { WaxProvider } from "@/context/WaxContext";
import { TransactionSuccessProvider } from "@/context/TransactionSuccessContext";
import Index from "./pages/Index";
import PowerUp from "./pages/PowerUp";
import Ram from "./pages/Ram";
import Locker from "./pages/Locker";
import Drops from "./pages/Drops";
import DropDetail from "./pages/DropDetail";
import Dao from "./pages/Dao";
import Farm from "./pages/Farm";
import CheeseNull from "./pages/CheeseNull";
import Drip from "./pages/Drip";
import Air from "./pages/Air";
import CheeseAnal from "./pages/CheeseAnal";
import Folio from "./pages/Folio";
import { BridgeRedirect } from "./components/bridge/BridgeRedirect";
import CheeseCrypt from "./pages/CheeseCrypt";
import BannerAds from "./pages/BannerAds";
import Disclaimer from "./pages/Disclaimer";
import Terms from "./pages/Terms";
import Privacy from "./pages/Privacy";
import Admin from "./pages/Admin";
import AdminGuide from "./pages/AdminGuide";
import NotFound from "./pages/NotFound";
import ScrollToTop from "./components/ScrollToTop";

const queryClient = new QueryClient();

const App = () => {
  // Apply dark class to html element for portals (dialogs, popovers, etc.)
  if (typeof document !== 'undefined') {
    document.documentElement.classList.add('dark');
  }

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WaxProvider>
          <TransactionSuccessProvider>
          <CartProvider>
            <Toaster />
            <Sonner />
            <CartDrawer />
            <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
              <ScrollToTop />
              <Routes>
                <Route path="/" element={<Index />} />
                <Route path="/powerup" element={<PowerUp />} />
                <Route path="/ram" element={<Ram />} />
                <Route path="/locker" element={<Locker />} />
                <Route path="/drops" element={<Drops />} />
                <Route path="/drops/:id" element={<DropDetail />} />
                <Route path="/dao" element={<Dao />} />
                <Route path="/dao/:daoName" element={<Dao />} />
                <Route path="/farm" element={<Farm />} />
                <Route path="/farm/:farmName" element={<Farm />} />
                <Route path="/cheesenull" element={<CheeseNull />} />
                <Route path="/drip" element={<Drip />} />
                {/* CHEESEAir — intentionally not linked from the header */}
                <Route path="/air" element={<Air />} />
                {/* CHEESEAnal — intentionally not linked from the header */}
                <Route path="/anal" element={<CheeseAnal />} />
                {/* CHEESEFolio — in testing, intentionally not linked anywhere */}
                <Route path="/folio" element={<Folio />} />
                <Route path="/bridge" element={<BridgeRedirect />} />
                {/* CHEESECrypt — encrypted messaging, intentionally not linked anywhere */}
                <Route path="/crypt" element={<CheeseCrypt />} />
                <Route path="/bannerads" element={<BannerAds />} />

                <Route path="/disclaimer" element={<Disclaimer />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/privacy" element={<Privacy />} />
                <Route path="/admin" element={<Admin />} />
                <Route path="/admin/guide" element={<AdminGuide />} />
                {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                <Route path="*" element={<NotFound />} />
              </Routes>
            </BrowserRouter>
          </CartProvider>
          </TransactionSuccessProvider>
        </WaxProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
