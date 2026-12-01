export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      account_transfers: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          date: string
          fee: number
          from_account_id: string
          id: string
          note: string
          to_account_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          date: string
          fee?: number
          from_account_id: string
          id?: string
          note?: string
          to_account_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          date?: string
          fee?: number
          from_account_id?: string
          id?: string
          note?: string
          to_account_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_transfers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_transfers_from_account_id_fkey"
            columns: ["from_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_transfers_to_account_id_fkey"
            columns: ["to_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts: {
        Row: {
          active: boolean
          created_at: string
          holder: string
          id: string
          kind: string
          name: string
          notes: string
          opening_balance: number
          opening_date: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          holder?: string
          id?: string
          kind?: string
          name: string
          notes?: string
          opening_balance?: number
          opening_date?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          holder?: string
          id?: string
          kind?: string
          name?: string
          notes?: string
          opening_balance?: number
          opening_date?: string
        }
        Relationships: []
      }
      capital_movements: {
        Row: {
          account_id: string
          amount: number
          created_at: string
          created_by: string | null
          date: string
          direction: string
          id: string
          note: string
          partner_name: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount: number
          created_at?: string
          created_by?: string | null
          date: string
          direction: string
          id?: string
          note?: string
          partner_name?: string
        }
        Update: {
          account_id?: string
          amount?: number
          created_at?: string
          created_by?: string | null
          date?: string
          direction?: string
          id?: string
          note?: string
          partner_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "capital_movements_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "capital_movements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          id: string
          kind: string
          name: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          kind: string
          name: string
        }
        Update: {
          id?: string
          kind?: string
          name?: string
        }
        Relationships: []
      }
      company_settings: {
        Row: {
          address: string
          currency: string
          id: number
          name: string
          phone: string
        }
        ComputedFields: never
        Insert: {
          address?: string
          currency?: string
          id?: number
          name?: string
          phone?: string
        }
        Update: {
          address?: string
          currency?: string
          id?: number
          name?: string
          phone?: string
        }
        Relationships: []
      }
      customers: {
        Row: {
          address: string
          created_at: string
          created_by: string | null
          id: string
          mobile: string
          name: string
          notes: string
        }
        ComputedFields: never
        Insert: {
          address?: string
          created_at?: string
          created_by?: string | null
          id?: string
          mobile?: string
          name: string
          notes?: string
        }
        Update: {
          address?: string
          created_at?: string
          created_by?: string | null
          id?: string
          mobile?: string
          name?: string
          notes?: string
        }
        Relationships: []
      }
      employees: {
        Row: {
          active: boolean
          attendance_id: string | null
          base_salary: number
          created_at: string
          id: string
          name: string
          role: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          attendance_id?: string | null
          base_salary?: number
          created_at?: string
          id?: string
          name: string
          role?: string
        }
        Update: {
          active?: boolean
          attendance_id?: string | null
          base_salary?: number
          created_at?: string
          id?: string
          name?: string
          role?: string
        }
        Relationships: []
      }
      expenses: {
        Row: {
          account_id: string | null
          amount: number
          category: string
          created_at: string
          date: string
          description: string
          id: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          amount: number
          category?: string
          created_at?: string
          date: string
          description?: string
          id?: string
        }
        Update: {
          account_id?: string | null
          amount?: number
          category?: string
          created_at?: string
          date?: string
          description?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_items: {
        Row: {
          brand: string | null
          category: string
          created_at: string
          id: string
          item_code: string | null
          length: number | null
          min_stock: number
          name: string
          purchase_price: number
          quantity: number
          width: number | null
        }
        ComputedFields: never
        Insert: {
          brand?: string | null
          category?: string
          created_at?: string
          id?: string
          item_code?: string | null
          length?: number | null
          min_stock?: number
          name: string
          purchase_price?: number
          quantity?: number
          width?: number | null
        }
        Update: {
          brand?: string | null
          category?: string
          created_at?: string
          id?: string
          item_code?: string | null
          length?: number | null
          min_stock?: number
          name?: string
          purchase_price?: number
          quantity?: number
          width?: number | null
        }
        Relationships: []
      }
      order_attachments: {
        Row: {
          id: string
          kind: string
          mime_type: string
          name: string
          order_id: string
          size: number
          storage_path: string
          uploaded_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          kind: string
          mime_type?: string
          name: string
          order_id: string
          size?: number
          storage_path: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          id?: string
          kind?: string
          mime_type?: string
          name?: string
          order_id?: string
          size?: number
          storage_path?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_attachments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_attachments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "production_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_attachments_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_materials: {
        Row: {
          created_at: string
          date: string
          id: string
          issued_by: string | null
          item_id: string
          note: string
          order_id: string
          quantity: number
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date?: string
          id?: string
          issued_by?: string | null
          item_id: string
          note?: string
          order_id: string
          quantity: number
          unit_cost?: number
        }
        Update: {
          created_at?: string
          date?: string
          id?: string
          issued_by?: string | null
          item_id?: string
          note?: string
          order_id?: string
          quantity?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_materials_issued_by_fkey"
            columns: ["issued_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_materials_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_materials_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_materials_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "production_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      order_status_history: {
        Row: {
          at: string
          changed_by: string | null
          id: string
          order_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          changed_by?: string | null
          id?: string
          order_id: string
          status: string
        }
        Update: {
          at?: string
          changed_by?: string | null
          id?: string
          order_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_status_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_status_history_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_status_history_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "production_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          created_at: string
          created_by: string | null
          customer_id: string
          date: string
          expected_date: string | null
          id: string
          installation_started_at: string | null
          installed_at: string | null
          installed_by: string | null
          item_count: number | null
          items: NonNullable<Json>
          material_budget: number
          notes: string
          number: string
          production_ended_at: string | null
          production_ended_by: string | null
          production_started_at: string | null
          production_started_by: string | null
          status: string
          total: number
          total_area: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          customer_id: string
          date: string
          expected_date?: string | null
          id?: string
          installation_started_at?: string | null
          installed_at?: string | null
          installed_by?: string | null
          item_count?: number | null
          items?: NonNullable<Json>
          material_budget?: number
          notes?: string
          number: string
          production_ended_at?: string | null
          production_ended_by?: string | null
          production_started_at?: string | null
          production_started_by?: string | null
          status?: string
          total?: number
          total_area?: number | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          customer_id?: string
          date?: string
          expected_date?: string | null
          id?: string
          installation_started_at?: string | null
          installed_at?: string | null
          installed_by?: string | null
          item_count?: number | null
          items?: NonNullable<Json>
          material_budget?: number
          notes?: string
          number?: string
          production_ended_at?: string | null
          production_ended_by?: string | null
          production_started_at?: string | null
          production_started_by?: string | null
          status?: string
          total?: number
          total_area?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_installed_by_fkey"
            columns: ["installed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_production_ended_by_fkey"
            columns: ["production_ended_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_production_started_by_fkey"
            columns: ["production_started_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          account_id: string | null
          amount: number
          created_at: string
          date: string
          id: string
          note: string
          order_id: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          amount: number
          created_at?: string
          date: string
          id?: string
          note?: string
          order_id: string
        }
        Update: {
          account_id?: string | null
          amount?: number
          created_at?: string
          date?: string
          id?: string
          note?: string
          order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "production_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      payroll_entries: {
        Row: {
          account_id: string | null
          bonus: number
          created_at: string
          deduction: number
          employee_id: string
          id: string
          month: string
          paid_at: string | null
          salary: number
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          bonus?: number
          created_at?: string
          deduction?: number
          employee_id: string
          id?: string
          month: string
          paid_at?: string | null
          salary?: number
        }
        Update: {
          account_id?: string | null
          bonus?: number
          created_at?: string
          deduction?: number
          employee_id?: string
          id?: string
          month?: string
          paid_at?: string | null
          salary?: number
        }
        Relationships: [
          {
            foreignKeyName: "payroll_entries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payroll_entries_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string
          id: string
          name: string
          role: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string
          id: string
          name: string
          role: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          name?: string
          role?: string
        }
        Relationships: []
      }
      purchase_attachments: {
        Row: {
          id: string
          mime_type: string
          name: string
          purchase_id: string
          size: number
          storage_path: string
          uploaded_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          mime_type?: string
          name: string
          purchase_id: string
          size?: number
          storage_path: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          id?: string
          mime_type?: string
          name?: string
          purchase_id?: string
          size?: number
          storage_path?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_attachments_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_attachments_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_items: {
        Row: {
          id: string
          item_id: string
          price: number
          purchase_id: string
          quantity: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          item_id: string
          price?: number
          purchase_id: string
          quantity: number
        }
        Update: {
          id?: string
          item_id?: string
          price?: number
          purchase_id?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_items_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_items_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
        ]
      }
      purchases: {
        Row: {
          created_at: string
          date: string
          id: string
          notes: string
          supplier_id: string
          total: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date: string
          id?: string
          notes?: string
          supplier_id: string
          total?: number
        }
        Update: {
          created_at?: string
          date?: string
          id?: string
          notes?: string
          supplier_id?: string
          total?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchases_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      stocktake_lines: {
        Row: {
          counted_qty: number
          id: string
          item_id: string
          stocktake_id: string
          system_qty: number
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          counted_qty?: number
          id?: string
          item_id: string
          stocktake_id: string
          system_qty?: number
          unit_cost?: number
        }
        Update: {
          counted_qty?: number
          id?: string
          item_id?: string
          stocktake_id?: string
          system_qty?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "stocktake_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stocktake_lines_stocktake_id_fkey"
            columns: ["stocktake_id"]
            isOneToOne: false
            referencedRelation: "stocktakes"
            referencedColumns: ["id"]
          },
        ]
      }
      stocktakes: {
        Row: {
          counted_by: string | null
          created_at: string
          date: string
          id: string
          note: string
        }
        ComputedFields: never
        Insert: {
          counted_by?: string | null
          created_at?: string
          date?: string
          id?: string
          note?: string
        }
        Update: {
          counted_by?: string | null
          created_at?: string
          date?: string
          id?: string
          note?: string
        }
        Relationships: [
          {
            foreignKeyName: "stocktakes_counted_by_fkey"
            columns: ["counted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_payments: {
        Row: {
          account_id: string | null
          amount: number
          created_at: string
          date: string
          id: string
          note: string
          purchase_id: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          amount: number
          created_at?: string
          date: string
          id?: string
          note?: string
          purchase_id: string
        }
        Update: {
          account_id?: string | null
          amount?: number
          created_at?: string
          date?: string
          id?: string
          note?: string
          purchase_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "supplier_payments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_payments_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          address: string
          created_at: string
          id: string
          name: string
          notes: string
          phone: string
        }
        ComputedFields: never
        Insert: {
          address?: string
          created_at?: string
          id?: string
          name: string
          notes?: string
          phone?: string
        }
        Update: {
          address?: string
          created_at?: string
          id?: string
          name?: string
          notes?: string
          phone?: string
        }
        Relationships: []
      }
    }
    Views: {
      production_jobs: {
        Row: {
          created_at: string | null
          customer_id: string | null
          customer_mobile: string | null
          customer_name: string | null
          date: string | null
          id: string | null
          installation_started_at: string | null
          installed_at: string | null
          item_count: number | null
          notes: string | null
          number: string | null
          production_ended_at: string | null
          production_started_at: string | null
          status: string | null
          total_area: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      advance_order_stage: {
        Args: { p_order: string; p_status: string }
        Returns: undefined
      }
      current_role_of_user: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      is_money_user: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_sales_user: { Args: Record<PropertyKey, never>; Returns: boolean }
      owns_customer: { Args: { p_customer: string }; Returns: boolean }
      owns_order: { Args: { p_order: string }; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
