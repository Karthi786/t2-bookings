import { Router } from 'express';
import { getSupabaseAdmin } from '../lib/supabase';
import { AppError, asyncHandler } from '../lib/errors';
import { escapePostgrestSearch } from '../lib/sanitize';
import { writeAuditLog } from '../lib/audit';
import { CACHE_KEYS, getOrSetCache, invalidatePackageCaches } from '../lib/cache';
import { getEnv } from '../config/env';
import { requireAuth, requireRole } from '../middleware/auth';
import { parseUuidParam, validateBody } from '../middleware/validate';
import {
  categoryInputSchema,
  createPackageSchema,
  departureInputSchema,
  updateCategorySchema,
  updateDepartureSchema,
  updatePackageSchema,
} from '../validators/schemas';

export const packagesRouter = Router();

packagesRouter.use(requireAuth);

interface CategoryInput {
  name: string;
  pricingUnit: string;
  price: number;
  description?: string;
  isActive?: boolean;
}

interface DepartureInput {
  startDate: string;
  endDate: string;
  availableSeats?: number | null;
  status?: string;
  notes?: string;
  isActive?: boolean;
}

packagesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const supabase = getSupabaseAdmin();
    const env = getEnv();
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const destination = typeof req.query.destination === 'string' ? req.query.destination : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const validStatus = status && ['draft', 'active', 'inactive'].includes(status) ? status : undefined;
    const canCache = !destination && !search;
    const cacheKey = CACHE_KEYS.packagesList(validStatus ?? 'all');

    const loadFormatted = async () => {
      let query = supabase
        .from('packages')
        .select(
          `
          id,
          name,
          destination,
          description,
          duration_days,
          duration_nights,
          itinerary,
          status,
          created_at,
          updated_at,
          package_categories (
            id,
            name,
            pricing_unit,
            price,
            description,
            is_active,
            created_at
          ),
          package_departures (
            id,
            start_date,
            end_date,
            available_seats,
            status,
            notes,
            is_active,
            created_at
          )
          `
        )
        .order('created_at', { ascending: false });

      if (validStatus) {
        query = query.eq('status', validStatus);
      }
      if (destination) {
        const safeDest = escapePostgrestSearch(destination);
        if (safeDest) query = query.ilike('destination', `%${safeDest}%`);
      }
      if (search) {
        const safeSearch = escapePostgrestSearch(search);
        if (safeSearch) {
          query = query.or(`name.ilike.%${safeSearch}%,destination.ilike.%${safeSearch}%`);
        }
      }

      const [{ data: packages, error }, { data: bookingAgg }] = await Promise.all([
        query,
        supabase
          .from('bookings')
          .select('package_id, departure_id, number_of_persons, booking_status')
          .neq('booking_status', 'cancelled'),
      ]);

      if (error) throw error;

      const bookedByPkg = new Map<string, number>();
      const bookedPaxByDep = new Map<string, number>();
      for (const b of bookingAgg ?? []) {
        if (b.package_id) {
          bookedByPkg.set(b.package_id as string, (bookedByPkg.get(b.package_id as string) ?? 0) + 1);
        }
        if (b.departure_id) {
          const current = bookedPaxByDep.get(b.departure_id as string) ?? 0;
          bookedPaxByDep.set(b.departure_id as string, current + Number(b.number_of_persons ?? 0));
        }
      }

      return (packages ?? []).map((p) => {
        const cats = Array.isArray(p.package_categories) ? p.package_categories : [];
        const deps = Array.isArray(p.package_departures) ? p.package_departures : [];
        return {
          id: p.id,
          name: p.name,
          destination: p.destination,
          description: p.description,
          durationDays: p.duration_days,
          durationNights: p.duration_nights,
          itinerary: p.itinerary,
          status: p.status,
          bookingCount: bookedByPkg.get(p.id as string) ?? 0,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
          categories: cats
            .filter((c) => c.is_active !== false)
            .map((c) => ({
              id: c.id,
              name: c.name,
              pricingUnit: c.pricing_unit,
              price: Number(c.price),
              description: c.description,
              isActive: c.is_active,
              createdAt: c.created_at,
            })),
          departures: deps
            .slice()
            .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))
            .map((d) => ({
              id: d.id,
              startDate: d.start_date,
              endDate: d.end_date,
              availableSeats: d.available_seats,
              bookedSeats: bookedPaxByDep.get(d.id as string) ?? 0,
              status: d.status,
              notes: d.notes,
              isActive: d.is_active,
              createdAt: d.created_at,
            })),
        };
      });
    };

    const formatted = canCache
      ? (await getOrSetCache(cacheKey, env.CACHE_TTL_PACKAGES, loadFormatted)).data
      : await loadFormatted();

    res.json({ packages: formatted });
  })
);

const DEFAULT_DESTINATIONS = [
  'Andaman',
  'Darjeeling',
  'Gangtok',
  'Kashmir',
  'Kerala',
  'Ladakh',
  'Manali',
  'Meghalaya',
  'Spiti',
];

/**
 * Returns default destinations merged with every distinct destination saved on packages,
 * so newly created destinations are reusable across package creation and filters.
 */
packagesRouter.get(
  '/destinations',
  asyncHandler(async (_req, res) => {
    const env = getEnv();
    const { data: destinations } = await getOrSetCache(
      CACHE_KEYS.destinations,
      env.CACHE_TTL_DESTINATIONS,
      async () => {
        const supabase = getSupabaseAdmin();
        const { data, error } = await supabase
          .from('packages')
          .select('destination')
          .neq('destination', '');

        if (error) throw error;

        const seen = new Map<string, string>();
        for (const d of DEFAULT_DESTINATIONS) {
          seen.set(d.toLowerCase(), d);
        }
        for (const row of data ?? []) {
          const val = String(row.destination ?? '').trim();
          if (!val || val.toLowerCase() === 'other') continue;
          if (!seen.has(val.toLowerCase())) {
            seen.set(val.toLowerCase(), val);
          }
        }

        return Array.from(seen.values()).sort((a, b) =>
          a.localeCompare(b, 'en', { sensitivity: 'base' })
        );
      }
    );

    res.json({ destinations });
  })
);

packagesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const supabase = getSupabaseAdmin();

    const [{ data: p, error }, { data: bookings }] = await Promise.all([
      supabase
        .from('packages')
        .select(
          `
          id, name, destination, description, duration_days, duration_nights, itinerary, status,
          created_at, updated_at,
          package_categories (id, name, pricing_unit, price, description, is_active, created_at),
          package_departures (id, start_date, end_date, available_seats, status, notes, is_active, created_at)
          `
        )
        .eq('id', packageId)
        .single(),
      supabase
        .from('bookings')
        .select(
          `
          id, booking_code, customer_id, category_id, departure_id,
          category_name_snapshot, travel_start_snapshot, travel_end_snapshot,
          number_of_persons, final_agreed_amount, booking_status, program_status, booking_date,
          customers:customer_id (id, customer_code, full_name, primary_mobile)
          `
        )
        .eq('package_id', packageId)
        .order('booking_date', { ascending: false }),
    ]);

    if (error || !p) {
      throw new AppError(404, 'PACKAGE_NOT_FOUND', 'Package not found.');
    }

    const catUsage = new Set((bookings ?? []).map((b) => b.category_id).filter(Boolean));
    const depUsage = new Map<string, number>();
    for (const b of bookings ?? []) {
      if (b.departure_id && b.booking_status !== 'cancelled') {
        depUsage.set(
          b.departure_id as string,
          (depUsage.get(b.departure_id as string) ?? 0) + Number(b.number_of_persons ?? 0)
        );
      }
    }

    const cats = Array.isArray(p.package_categories) ? p.package_categories : [];
    const deps = Array.isArray(p.package_departures) ? p.package_departures : [];

    res.json({
      package: {
        id: p.id,
        name: p.name,
        destination: p.destination,
        description: p.description,
        durationDays: p.duration_days,
        durationNights: p.duration_nights,
        itinerary: p.itinerary,
        status: p.status,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        categories: cats
          .filter((c) => c.is_active !== false)
          .map((c) => ({
            id: c.id,
            name: c.name,
            pricingUnit: c.pricing_unit,
            price: Number(c.price),
            description: c.description,
            isActive: c.is_active,
            isReferenced: catUsage.has(c.id),
          })),
        departures: deps
          .slice()
          .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))
          .map((d) => ({
            id: d.id,
            startDate: d.start_date,
            endDate: d.end_date,
            availableSeats: d.available_seats,
            bookedSeats: depUsage.get(d.id as string) ?? 0,
            status: d.status,
            notes: d.notes,
            isActive: d.is_active,
            isReferenced: depUsage.has(d.id as string),
          })),
        customers: (bookings ?? []).map((b) => {
          const cust = Array.isArray(b.customers) ? b.customers[0] : b.customers;
          return {
            bookingId: b.id,
            bookingCode: b.booking_code,
            customerId: b.customer_id,
            customerCode: cust?.customer_code ?? '',
            customerName: cust?.full_name ?? '',
            primaryMobile: cust?.primary_mobile ?? '',
            categoryName: b.category_name_snapshot ?? '',
            travelStart: b.travel_start_snapshot,
            travelEnd: b.travel_end_snapshot,
            numberOfPersons: Number(b.number_of_persons ?? 0),
            finalAgreedAmount: Number(b.final_agreed_amount ?? 0),
            bookingStatus: b.booking_status,
            programStatus: b.program_status,
            bookingDate: b.booking_date,
          };
        }),
      },
    });
  })
);

packagesRouter.post(
  '/',
  validateBody(createPackageSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as {
      name: string;
      destination: string;
      description: string;
      durationDays?: number | null;
      durationNights?: number | null;
      itinerary: string;
      status: 'draft' | 'active' | 'inactive';
      categories: CategoryInput[];
      departures: DepartureInput[];
    };

    // Check duplicate departures inside the same request payload
    const seenDates = new Set<string>();
    for (const d of body.departures) {
      const key = `${d.startDate}::${d.endDate}`;
      if (seenDates.has(key)) {
        throw new AppError(
          409,
          'DUPLICATE_DEPARTURE',
          `Duplicate departure dates detected: ${d.startDate} to ${d.endDate}.`
        );
      }
      seenDates.add(key);
    }

    const supabase = getSupabaseAdmin();
    const { data: pkg, error: pkgErr } = await supabase
      .from('packages')
      .insert({
        name: body.name,
        destination: body.destination,
        description: body.description,
        duration_days: body.durationDays ?? null,
        duration_nights: body.durationNights ?? null,
        itinerary: body.itinerary,
        status: body.status,
        created_by: req.authUser!.id,
        updated_by: req.authUser!.id,
      })
      .select('id, name, destination, status')
      .single();

    if (pkgErr || !pkg) {
      throw pkgErr ?? new AppError(500, 'PACKAGE_CREATE_FAILED', 'Unable to create package.');
    }

    if (body.categories.length > 0) {
      const { error: catErr } = await supabase.from('package_categories').insert(
        body.categories.map((c) => ({
          package_id: pkg.id,
          name: c.name,
          pricing_unit: c.pricingUnit,
          price: c.price,
          description: c.description ?? '',
          is_active: c.isActive ?? true,
        }))
      );
      if (catErr) throw catErr;
    }

    if (body.departures.length > 0) {
      const { error: depErr } = await supabase.from('package_departures').insert(
        body.departures.map((d) => ({
          package_id: pkg.id,
          start_date: d.startDate,
          end_date: d.endDate,
          available_seats: d.availableSeats ?? null,
          status: d.status ?? 'available',
          notes: d.notes ?? '',
          is_active: d.isActive ?? true,
        }))
      );
      if (depErr) throw depErr;
    }

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_CREATED',
      entityType: 'package',
      entityId: pkg.id as string,
      newValues: {
        name: body.name,
        destination: body.destination,
        status: body.status,
        categoriesCount: body.categories.length,
        departuresCount: body.departures.length,
      },
    });

    await invalidatePackageCaches(pkg.id as string);

    res.status(201).json({ package: pkg });
  })
);

packagesRouter.patch(
  '/:id',
  validateBody(updatePackageSchema),
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const body = req.body as {
      name?: string;
      destination?: string;
      description?: string;
      durationDays?: number | null;
      durationNights?: number | null;
      itinerary?: string;
      status?: 'draft' | 'active' | 'inactive';
    };

    const supabase = getSupabaseAdmin();
    const { data: existing, error: findErr } = await supabase
      .from('packages')
      .select('id, name, destination, status')
      .eq('id', packageId)
      .single();

    if (findErr || !existing) {
      throw new AppError(404, 'PACKAGE_NOT_FOUND', 'Package not found.');
    }

    // Only Manager/Owner can deactivate an active package
    if (body.status === 'inactive' && req.authUser!.role === 'team') {
      throw new AppError(403, 'FORBIDDEN', 'Only Managers or the Owner can deactivate packages.');
    }

    const nextStatus = body.status ?? existing.status;
    const nextDest = body.destination ?? existing.destination;
    if (nextStatus === 'active' && !String(nextDest ?? '').trim()) {
      throw new AppError(400, 'DESTINATION_REQUIRED', 'Active packages must have a destination.');
    }

    const updates: Record<string, unknown> = { updated_by: req.authUser!.id };
    if (body.name !== undefined) updates.name = body.name;
    if (body.destination !== undefined) updates.destination = body.destination;
    if (body.description !== undefined) updates.description = body.description;
    if (body.durationDays !== undefined) updates.duration_days = body.durationDays;
    if (body.durationNights !== undefined) updates.duration_nights = body.durationNights;
    if (body.itinerary !== undefined) updates.itinerary = body.itinerary;
    if (body.status !== undefined) updates.status = body.status;

    const { data: updated, error: updErr } = await supabase
      .from('packages')
      .update(updates)
      .eq('id', packageId)
      .select('id, name, destination, description, duration_days, duration_nights, itinerary, status, updated_at')
      .single();

    if (updErr || !updated) throw updErr ?? new AppError(500, 'UPDATE_FAILED', 'Unable to update package.');

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_UPDATED',
      entityType: 'package',
      entityId: packageId,
      oldValues: { name: existing.name, destination: existing.destination, status: existing.status },
      newValues: updates,
    });

    await invalidatePackageCaches(packageId);

    res.json({ package: updated });
  })
);

// Categories
packagesRouter.post(
  '/:id/categories',
  validateBody(categoryInputSchema),
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const body = req.body as CategoryInput;
    const supabase = getSupabaseAdmin();

    const { data: cat, error } = await supabase
      .from('package_categories')
      .insert({
        package_id: packageId,
        name: body.name,
        pricing_unit: body.pricingUnit,
        price: body.price,
        description: body.description ?? '',
        is_active: body.isActive ?? true,
      })
      .select('id, name, pricing_unit, price, description, is_active')
      .single();

    if (error || !cat) throw error ?? new AppError(500, 'CATEGORY_CREATE_FAILED', 'Unable to add category.');

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_CATEGORY_ADDED',
      entityType: 'package_category',
      entityId: cat.id as string,
      newValues: { package_id: packageId, ...body },
    });

    await invalidatePackageCaches(packageId);

    res.status(201).json({
      category: {
        id: cat.id,
        name: cat.name,
        pricingUnit: cat.pricing_unit,
        price: Number(cat.price),
        description: cat.description,
        isActive: cat.is_active,
      },
    });
  })
);

packagesRouter.patch(
  '/:id/categories/:categoryId',
  validateBody(updateCategorySchema),
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const categoryId = parseUuidParam(req.params.categoryId, 'category ID');
    const body = req.body as Partial<CategoryInput>;
    const supabase = getSupabaseAdmin();

    const updates: Record<string, unknown> = {};
    if (body.name !== undefined) updates.name = body.name;
    if (body.pricingUnit !== undefined) updates.pricing_unit = body.pricingUnit;
    if (body.price !== undefined) updates.price = body.price;
    if (body.description !== undefined) updates.description = body.description;
    if (body.isActive !== undefined) updates.is_active = body.isActive;

    const { data: cat, error } = await supabase
      .from('package_categories')
      .update(updates)
      .eq('id', categoryId)
      .eq('package_id', packageId)
      .select('id, name, pricing_unit, price, description, is_active')
      .single();

    if (error || !cat) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found for this package.');
    }

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_CATEGORY_UPDATED',
      entityType: 'package_category',
      entityId: categoryId,
      newValues: updates,
    });

    await invalidatePackageCaches(packageId);

    res.json({
      category: {
        id: cat.id,
        name: cat.name,
        pricingUnit: cat.pricing_unit,
        price: Number(cat.price),
        description: cat.description,
        isActive: cat.is_active,
      },
    });
  })
);

packagesRouter.delete(
  '/:id/categories/:categoryId',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const categoryId = parseUuidParam(req.params.categoryId, 'category ID');
    const supabase = getSupabaseAdmin();

    const { count } = await supabase
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .eq('category_id', categoryId);

    if ((count ?? 0) > 0) {
      // Soft-remove so existing bookings and historical snapshots stay intact
      const { error: softErr } = await supabase
        .from('package_categories')
        .update({ is_active: false })
        .eq('id', categoryId)
        .eq('package_id', packageId);

      if (softErr) throw softErr;

      await writeAuditLog({
        actor: req.authUser!,
        action: 'PACKAGE_CATEGORY_DEACTIVATED',
        entityType: 'package_category',
        entityId: categoryId,
        metadata: { packageId, referencedBookings: count },
      });

      await invalidatePackageCaches(packageId);

    res.json({ message: 'Category removed from package. Existing bookings remain unchanged.' });
      return;
    }

    const { error } = await supabase
      .from('package_categories')
      .delete()
      .eq('id', categoryId)
      .eq('package_id', packageId);

    if (error) throw error;

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_CATEGORY_DELETED',
      entityType: 'package_category',
      entityId: categoryId,
      metadata: { packageId },
    });

    await invalidatePackageCaches(packageId);

    res.json({ message: 'Category removed.' });
  })
);

// Departures
packagesRouter.post(
  '/:id/departures',
  validateBody(departureInputSchema),
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const body = req.body as DepartureInput;
    const supabase = getSupabaseAdmin();

    const { data: dup } = await supabase
      .from('package_departures')
      .select('id')
      .eq('package_id', packageId)
      .eq('start_date', body.startDate)
      .eq('end_date', body.endDate)
      .maybeSingle();

    if (dup) {
      throw new AppError(
        409,
        'DUPLICATE_DEPARTURE',
        `A departure from ${body.startDate} to ${body.endDate} already exists for this package.`
      );
    }

    const { data: dep, error } = await supabase
      .from('package_departures')
      .insert({
        package_id: packageId,
        start_date: body.startDate,
        end_date: body.endDate,
        available_seats: body.availableSeats ?? null,
        status: body.status ?? 'available',
        notes: body.notes ?? '',
        is_active: body.isActive ?? true,
      })
      .select('id, start_date, end_date, available_seats, status, notes, is_active')
      .single();

    if (error || !dep) throw error ?? new AppError(500, 'DEPARTURE_CREATE_FAILED', 'Unable to add departure.');

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_DEPARTURE_ADDED',
      entityType: 'package_departure',
      entityId: dep.id as string,
      newValues: { package_id: packageId, ...body },
    });

    await invalidatePackageCaches(packageId);

    res.status(201).json({
      departure: {
        id: dep.id,
        startDate: dep.start_date,
        endDate: dep.end_date,
        availableSeats: dep.available_seats,
        status: dep.status,
        notes: dep.notes,
        isActive: dep.is_active,
      },
    });
  })
);

packagesRouter.patch(
  '/:id/departures/:departureId',
  validateBody(updateDepartureSchema),
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const departureId = parseUuidParam(req.params.departureId, 'departure ID');
    const body = req.body as Partial<DepartureInput>;
    const supabase = getSupabaseAdmin();

    const { data: existing } = await supabase
      .from('package_departures')
      .select('id, start_date, end_date')
      .eq('id', departureId)
      .eq('package_id', packageId)
      .single();

    if (!existing) {
      throw new AppError(404, 'DEPARTURE_NOT_FOUND', 'Departure not found for this package.');
    }

    const nextStart = body.startDate ?? (existing.start_date as string);
    const nextEnd = body.endDate ?? (existing.end_date as string);
    if (nextEnd < nextStart) {
      throw new AppError(400, 'INVALID_DATES', 'End date must be on or after start date.');
    }

    const updates: Record<string, unknown> = {};
    if (body.startDate !== undefined) updates.start_date = body.startDate;
    if (body.endDate !== undefined) updates.end_date = body.endDate;
    if (body.availableSeats !== undefined) updates.available_seats = body.availableSeats;
    if (body.status !== undefined) updates.status = body.status;
    if (body.notes !== undefined) updates.notes = body.notes;
    if (body.isActive !== undefined) updates.is_active = body.isActive;

    const { data: dep, error } = await supabase
      .from('package_departures')
      .update(updates)
      .eq('id', departureId)
      .eq('package_id', packageId)
      .select('id, start_date, end_date, available_seats, status, notes, is_active')
      .single();

    if (error?.code === '23505') {
      throw new AppError(
        409,
        'DUPLICATE_DEPARTURE',
        `A departure from ${nextStart} to ${nextEnd} already exists for this package.`
      );
    }
    if (error || !dep) throw error ?? new AppError(500, 'DEPARTURE_UPDATE_FAILED', 'Unable to update departure.');

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_DEPARTURE_UPDATED',
      entityType: 'package_departure',
      entityId: departureId,
      newValues: updates,
    });

    await invalidatePackageCaches(packageId);

    res.json({
      departure: {
        id: dep.id,
        startDate: dep.start_date,
        endDate: dep.end_date,
        availableSeats: dep.available_seats,
        status: dep.status,
        notes: dep.notes,
        isActive: dep.is_active,
      },
    });
  })
);

packagesRouter.delete(
  '/:id/departures/:departureId',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const departureId = parseUuidParam(req.params.departureId, 'departure ID');
    const supabase = getSupabaseAdmin();

    const { count } = await supabase
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .eq('departure_id', departureId);

    if ((count ?? 0) > 0) {
      // Soft-remove so existing bookings and historical snapshots stay intact
      const { error: softErr } = await supabase
        .from('package_departures')
        .update({ is_active: false })
        .eq('id', departureId)
        .eq('package_id', packageId);

      if (softErr) throw softErr;

      await writeAuditLog({
        actor: req.authUser!,
        action: 'PACKAGE_DEPARTURE_DEACTIVATED',
        entityType: 'package_departure',
        entityId: departureId,
        metadata: { packageId, referencedBookings: count },
      });

      await invalidatePackageCaches(packageId);

    res.json({ message: 'Departure date removed from package. Existing bookings remain unchanged.' });
      return;
    }

    const { error } = await supabase
      .from('package_departures')
      .delete()
      .eq('id', departureId)
      .eq('package_id', packageId);

    if (error) throw error;

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_DEPARTURE_DELETED',
      entityType: 'package_departure',
      entityId: departureId,
      metadata: { packageId },
    });

    await invalidatePackageCaches(packageId);

    res.json({ message: 'Departure date removed.' });
  })
);

packagesRouter.delete(
  '/:id',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const packageId = parseUuidParam(req.params.id, 'package ID');
    const supabase = getSupabaseAdmin();

    const { data: existing, error: fetchErr } = await supabase
      .from('packages')
      .select('id, name, destination')
      .eq('id', packageId)
      .single();

    if (fetchErr || !existing) {
      throw new AppError(404, 'PACKAGE_NOT_FOUND', 'Package not found.');
    }

    const { data: pkgBookings, error: bookingsFetchErr } = await supabase
      .from('bookings')
      .select('id')
      .eq('package_id', packageId);

    if (bookingsFetchErr) throw bookingsFetchErr;

    const bookingIds = (pkgBookings ?? []).map((b: { id: string }) => b.id);

    if (bookingIds.length > 0) {
      const childTables = [
        'receipts',
        'communication_logs',
        'gst_transactions',
        'gst_records',
        'payments',
      ] as const;

      for (const table of childTables) {
        const { error: childErr } = await supabase
          .from(table)
          .delete()
          .in('booking_id', bookingIds);
        if (childErr) throw childErr;
      }

      const { error: bookingsDelErr } = await supabase
        .from('bookings')
        .delete()
        .eq('package_id', packageId);
      if (bookingsDelErr) throw bookingsDelErr;
    }

    const { error: depDelErr } = await supabase
      .from('package_departures')
      .delete()
      .eq('package_id', packageId);
    if (depDelErr) throw depDelErr;

    const { error: catDelErr } = await supabase
      .from('package_categories')
      .delete()
      .eq('package_id', packageId);
    if (catDelErr) throw catDelErr;

    const { error: pkgDelErr } = await supabase
      .from('packages')
      .delete()
      .eq('id', packageId);
    if (pkgDelErr) throw pkgDelErr;

    await writeAuditLog({
      actor: req.authUser!,
      action: 'PACKAGE_DELETED',
      entityType: 'package',
      entityId: packageId,
      oldValues: existing,
    });

    await invalidatePackageCaches(packageId);

    res.json({ message: 'Package and all associated data deleted permanently.' });
  })
);
