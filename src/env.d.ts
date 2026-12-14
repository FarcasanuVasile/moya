/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    /** Supabase client for this request. Created on first use. */
    supabase: () => import('@supabase/supabase-js').SupabaseClient;
    /** The logged-in customer, or null. Checked with Supabase on first use, then kept for the request. */
    getUser: () => Promise<import('@supabase/supabase-js').User | null>;
  }
}
