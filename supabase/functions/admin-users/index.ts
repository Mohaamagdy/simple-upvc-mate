import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/**
 * Managing logins (create, delete, reset a password, deactivate) requires the
 * service-role key, which must NEVER reach the browser. So it lives here, on
 * the server, behind two checks:
 *   1. the caller's token must belong to a real signed-in user (checked below
 *      with auth.getUser — the gateway's verify_jwt is off), and
 *   2. the caller's profile must be an ACTIVE partner.
 * An accountant calling this gets a 403, even with a valid token.
 *
 * Deployed to the Supabase project as the `admin-users` function.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: caller } = await admin.auth.getUser(jwt);
    if (!caller?.user) return json({ error: "Not signed in" }, 401);

    const { data: profile } = await admin
      .from("profiles")
      .select("role, active")
      .eq("id", caller.user.id)
      .single();

    if (profile?.role !== "partner" || profile?.active === false) {
      return json({ error: "Partners only" }, 403);
    }

    const body = await req.json();
    const action = body.action ?? "create";

    if (action === "create") {
      const { email, password, name, role } = body;
      if (!email || !password || !name) {
        return json({ error: "Email, password and name are required" }, 400);
      }
      if (role !== "partner" && role !== "accountant" && role !== "technician" && role !== "sales") {
        return json(
          { error: "Role must be partner, accountant, technician or sales" },
          400,
        );
      }
      if (String(password).length < 8) {
        return json({ error: "Password must be at least 8 characters" }, 400);
      }

      const { data: created, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error || !created?.user) {
        return json({ error: error?.message ?? "Could not create user" }, 400);
      }

      const { error: pErr } = await admin
        .from("profiles")
        .insert({ id: created.user.id, name, role, email });

      if (pErr) {
        // Don't leave an orphan login with no profile behind.
        await admin.auth.admin.deleteUser(created.user.id);
        return json({ error: pErr.message }, 400);
      }

      return json({ ok: true, id: created.user.id });
    }

    if (action === "delete") {
      const { id } = body;
      if (!id) return json({ error: "id is required" }, 400);
      if (id === caller.user.id) {
        return json({ error: "You cannot delete your own login" }, 400);
      }
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    // The partner sets a new password for someone who forgot theirs.
    if (action === "set_password") {
      const { id, password } = body;
      if (!id) return json({ error: "id is required" }, 400);
      if (String(password ?? "").length < 8) {
        return json({ error: "Password must be at least 8 characters" }, 400);
      }
      const { error } = await admin.auth.admin.updateUserById(id, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    // Deactivate / reactivate (0031). The profile flag cuts all data access
    // at once; the ban stops them signing in again. The trigger refuses
    // deactivating the last partner.
    if (action === "set_active") {
      const { id, active } = body;
      if (!id || typeof active !== "boolean") {
        return json({ error: "id and active are required" }, 400);
      }
      if (id === caller.user.id) {
        return json({ error: "CANNOT_DEACTIVATE_SELF" }, 400);
      }
      const { error: pErr } = await admin.from("profiles").update({ active }).eq("id", id);
      if (pErr) return json({ error: pErr.message }, 400);
      const { error } = await admin.auth.admin.updateUserById(id, {
        ban_duration: active ? "none" : "876000h",
      });
      if (error) {
        // Keep the two in step: undo the flag if the login could not follow.
        await admin.from("profiles").update({ active: !active }).eq("id", id);
        return json({ error: error.message }, 400);
      }
      return json({ ok: true });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
