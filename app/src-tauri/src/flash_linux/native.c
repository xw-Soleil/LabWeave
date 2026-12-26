#include <gtk/gtk.h>
#include <gdk/gdkx.h>
#include <X11/keysym.h>
#include <atspi/atspi.h>
#include <unistd.h>

typedef struct {
    guint8 *png;
    gsize length;
    char *portal_uri, *title, *reference;
    int page;
} Capture;

void lw_linux_clear(Capture *out) {
    g_free(out->png);
    g_free(out->portal_uri);
    g_free(out->title);
    g_free(out->reference);
}

#define DESKTOP "org.freedesktop.portal.Desktop"
#define DESKTOP_PATH "/org/freedesktop/portal/desktop"
#define SHORTCUTS "org.freedesktop.portal.GlobalShortcuts"
#define SCREENSHOT "org.freedesktop.portal.Screenshot"
#define SHORTCUT_ID "labweave-flash"

static void (*notify)(int);
static gboolean x11;

typedef struct {
    const char *path;
    GVariant *results;
    gboolean finished;
    guint code;
} Request;

static void response(GDBusConnection *bus, const char *sender, const char *path,
                     const char *interface, const char *signal, GVariant *data, gpointer user) {
    Request *r = user;
    if (!r->finished && g_str_equal(r->path, path) &&
        g_variant_is_of_type(data, G_VARIANT_TYPE("(ua{sv})"))) {
        g_variant_get(data, "(u@a{sv})", &r->code, &r->results);
        r->finished = TRUE;
    }
}

static gboolean timeout(gpointer user) {
    Request *r = user;
    r->finished = TRUE;
    return G_SOURCE_REMOVE;
}

// These requests run on private GLib contexts. Subscribe before the method call:
// the portal can emit Response before the client receives the request path.
static int request(GDBusConnection *bus, const char *interface, const char *method,
                   GVariant *params, GVariant **results) {
    Request r = { .code = 2 };
    guint sub = g_dbus_connection_signal_subscribe(bus, DESKTOP, "org.freedesktop.portal.Request",
        "Response", NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, response, &r, NULL);
    g_autoptr(GVariant) handle = g_dbus_connection_call_sync(bus, DESKTOP, DESKTOP_PATH,
        interface, method, params, G_VARIANT_TYPE("(o)"), G_DBUS_CALL_FLAGS_NONE, 5000, NULL, NULL);
    if (handle) {
        g_variant_get(handle, "(&o)", &r.path);
        GMainContext *context = g_main_context_get_thread_default();
        g_autoptr(GSource) timer = g_timeout_source_new_seconds(120);
        g_source_set_callback(timer, timeout, &r, NULL);
        g_source_attach(timer, context);
        while (!r.finished) g_main_context_iteration(context, TRUE);
        g_source_destroy(timer);
        if (!r.results) {
            g_dbus_connection_call(bus, DESKTOP, r.path, "org.freedesktop.portal.Request", "Close",
                NULL, NULL, G_DBUS_CALL_FLAGS_NONE, 1000, NULL, NULL, NULL);
        }
    }
    g_dbus_connection_signal_unsubscribe(bus, sub);
    *results = r.results;
    if (!r.results) return -1;
    return r.code == 0 ? 1 : r.code == 1 ? 0 : -2;
}

static guint screenshot_property(GDBusConnection *bus, const char *name) {
    g_autoptr(GVariant) answer = g_dbus_connection_call_sync(bus, DESKTOP, DESKTOP_PATH,
        "org.freedesktop.DBus.Properties", "Get", g_variant_new("(ss)", SCREENSHOT, name),
        G_VARIANT_TYPE("(v)"), G_DBUS_CALL_FLAGS_NONE, 3000, NULL, NULL);
    if (!answer) return 0;
    g_autoptr(GVariant) value = NULL;
    g_variant_get(answer, "(v)", &value);
    return g_variant_is_of_type(value, G_VARIANT_TYPE_UINT32) ? g_variant_get_uint32(value) : 0;
}

static int portal_capture(Capture *out) {
    g_autoptr(GDBusConnection) bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    if (!bus) return -1;
    guint version = screenshot_property(bus, "version");
    if (version < 2) return -1; // v1 would silently capture the entire desktop.
    GVariantBuilder options;
    g_variant_builder_init(&options, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&options, "{sv}", "interactive", g_variant_new_boolean(TRUE));
    if (version >= 3 && (screenshot_property(bus, "AvailableTargets") & 4))
        g_variant_builder_add(&options, "{sv}", "target", g_variant_new_uint32(4));
    g_autoptr(GVariant) results = NULL;
    int code = request(bus, SCREENSHOT, "Screenshot", g_variant_new("(sa{sv})", "", &options), &results);
    if (code == 1 && !g_variant_lookup(results, "uri", "s", &out->portal_uri)) return -1;
    return code;
}

static gboolean has_binding(GVariant *shortcuts) {
    if (!shortcuts) return FALSE;
    GVariantIter iter;
    const char *id;
    GVariant *properties;
    g_variant_iter_init(&iter, shortcuts);
    while (g_variant_iter_next(&iter, "(&s@a{sv})", &id, &properties)) {
        g_variant_unref(properties);
        if (g_str_equal(id, SHORTCUT_ID)) return TRUE;
    }
    return FALSE;
}

static void shortcut_signal(GDBusConnection *bus, const char *sender, const char *path,
                            const char *interface, const char *signal, GVariant *data, gpointer session) {
    if (!g_variant_is_of_type(data, G_VARIANT_TYPE("(osta{sv})")) &&
        !g_variant_is_of_type(data, G_VARIANT_TYPE("(oa(sa{sv}))"))) return;
    const char *target;
    g_variant_get_child(data, 0, "&o", &target);
    if (!g_str_equal(session, target)) return;
    if (g_str_equal(signal, "Activated") && g_variant_is_of_type(data, G_VARIANT_TYPE("(osta{sv})"))) {
        const char *id;
        g_variant_get_child(data, 1, "&s", &id);
        if (g_str_equal(id, SHORTCUT_ID)) notify(2);
    } else if (g_str_equal(signal, "ShortcutsChanged") && g_variant_is_of_type(data, G_VARIANT_TYPE("(oa(sa{sv}))"))) {
        g_autoptr(GVariant) list = g_variant_get_child_value(data, 1);
        notify(has_binding(list));
    }
}

static void session_closed(GDBusConnection *bus, const char *sender, const char *path,
                           const char *interface, const char *signal, GVariant *data, gpointer user) {
    g_main_loop_quit(user);
}

static void bind_portal(GMainContext *context) {
    g_autoptr(GDBusConnection) bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    if (!bus) return;
    GVariantBuilder options;
    g_variant_builder_init(&options, G_VARIANT_TYPE_VARDICT);
    g_autofree char *token = g_strdup_printf("lw_%u", g_random_int());
    g_variant_builder_add(&options, "{sv}", "session_handle_token", g_variant_new_string(token));
    g_autoptr(GVariant) created = NULL;
    if (request(bus, SHORTCUTS, "CreateSession", g_variant_new("(a{sv})", &options), &created) != 1) return;
    const char *session = NULL;
    if (!g_variant_lookup(created, "session_handle", "&s", &session) || !g_variant_is_object_path(session)) return;
    GVariantBuilder shortcuts, properties;
    g_variant_builder_init(&shortcuts, G_VARIANT_TYPE("a(sa{sv})"));
    g_variant_builder_init(&properties, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&properties, "{sv}", "description", g_variant_new_string("LabWeave · Capture inspiration"));
    g_variant_builder_add(&properties, "{sv}", "preferred_trigger", g_variant_new_string("CTRL+SHIFT+a"));
    g_variant_builder_add(&shortcuts, "(sa{sv})", SHORTCUT_ID, &properties);
    g_autoptr(GVariant) result = NULL;
    g_autoptr(GMainLoop) loop = g_main_loop_new(context, FALSE);
    if (request(bus, SHORTCUTS, "BindShortcuts",
                g_variant_new("(oa(sa{sv})sa{sv})", session, &shortcuts, "", NULL), &result) == 1) {
        g_autoptr(GVariant) bindings = g_variant_lookup_value(result, "shortcuts", G_VARIANT_TYPE("a(sa{sv})"));
        guint activated = g_dbus_connection_signal_subscribe(bus, DESKTOP, SHORTCUTS, NULL, DESKTOP_PATH,
            NULL, G_DBUS_SIGNAL_FLAGS_NONE, shortcut_signal, (gpointer)session, NULL);
        guint closed = g_dbus_connection_signal_subscribe(bus, DESKTOP, "org.freedesktop.portal.Session", "Closed",
            session, NULL, G_DBUS_SIGNAL_FLAGS_NONE, session_closed, loop, NULL);
        notify(has_binding(bindings));
        g_main_loop_run(loop);
        g_dbus_connection_signal_unsubscribe(bus, activated);
        g_dbus_connection_signal_unsubscribe(bus, closed);
    }
    g_dbus_connection_call(bus, DESKTOP, session, "org.freedesktop.portal.Session", "Close",
        NULL, NULL, G_DBUS_CALL_FLAGS_NONE, 1000, NULL, NULL, NULL);
}

static gpointer portal_worker(gpointer unused) {
    g_autoptr(GMainContext) context = g_main_context_new();
    g_main_context_push_thread_default(context);
    bind_portal(context);
    g_main_context_pop_thread_default(context);
    notify(0);
    return NULL;
}

static GdkFilterReturn filter(GdkXEvent *raw, GdkEvent *event, gpointer data) {
    XEvent *xevent = raw;
    if (xevent->type == KeyPress && xevent->xkey.window == DefaultRootWindow(xevent->xkey.display)
        && xevent->xkey.keycode == GPOINTER_TO_UINT(data)
        && (xevent->xkey.state & ~(LockMask | Mod2Mask)) == (ControlMask | ShiftMask)) {
        notify(2);
        return GDK_FILTER_REMOVE;
    }
    return GDK_FILTER_CONTINUE;
}

int lw_linux_install(void (*callback)(int)) {
    notify = callback;
    GdkDisplay *display = gdk_display_get_default();
    // GTK may itself be using XWayland, whose key grabs and root window exclude native Wayland apps.
    x11 = GDK_IS_X11_DISPLAY(display) && g_strcmp0(g_getenv("XDG_SESSION_TYPE"), "wayland") != 0 &&
          (!g_getenv("WAYLAND_DISPLAY") || !g_strcmp0(g_getenv("XDG_SESSION_TYPE"), "x11"));
    if (!x11) {
        GThread *thread = g_thread_try_new("flash-portal", portal_worker, NULL, NULL);
        if (thread) g_thread_unref(thread);
        return 0;
    }
    Display *dpy = gdk_x11_display_get_xdisplay(display);
    KeyCode key = XKeysymToKeycode(dpy, XK_a);
    if (!key) return 0;
    unsigned locks[] = { 0, LockMask, Mod2Mask, LockMask | Mod2Mask };
    gdk_x11_display_error_trap_push(display);
    for (guint i = 0; i < G_N_ELEMENTS(locks); i++)
        XGrabKey(dpy, key, ControlMask | ShiftMask | locks[i], DefaultRootWindow(dpy),
                 False, GrabModeAsync, GrabModeAsync);
    if (gdk_x11_display_error_trap_pop(display)) {
        for (guint i = 0; i < G_N_ELEMENTS(locks); i++)
            XUngrabKey(dpy, key, ControlMask | ShiftMask | locks[i], DefaultRootWindow(dpy));
        return 0;
    }
    gdk_window_add_filter(NULL, filter, GUINT_TO_POINTER(key));
    return 1;
}

typedef struct {
    GAsyncQueue *done;
    GdkPixbuf *screen;
    GdkPixbuf *selected;
    GdkSeat *seat;
    int x, y, end_x, end_y, scale;
    gboolean dragging;
    int status;
} Selection;

static gboolean draw(GtkWidget *overlay, cairo_t *cr, Selection *s) {
    cairo_save(cr);
    cairo_scale(cr, 1.0 / s->scale, 1.0 / s->scale);
    gdk_cairo_set_source_pixbuf(cr, s->screen, 0, 0);
    cairo_paint(cr);
    cairo_restore(cr);
    cairo_set_fill_rule(cr, CAIRO_FILL_RULE_EVEN_ODD);
    cairo_rectangle(cr, 0, 0, gtk_widget_get_allocated_width(overlay), gtk_widget_get_allocated_height(overlay));
    if (s->dragging) cairo_rectangle(cr, s->x, s->y, s->end_x - s->x, s->end_y - s->y);
    cairo_set_source_rgba(cr, 0, 0, 0, 0.28);
    cairo_fill(cr);
    if (s->dragging) {
        cairo_rectangle(cr, s->x, s->y, s->end_x - s->x, s->end_y - s->y);
        cairo_set_source_rgb(cr, 0.28, 0.56, 0.95);
        cairo_set_line_width(cr, 1.5);
        cairo_stroke(cr);
    }
    return TRUE;
}

static gboolean selection_event(GtkWidget *overlay, GdkEvent *event, Selection *s) {
    switch (event->type) {
        case GDK_BUTTON_PRESS:
            if (event->button.button == 3) break;
            if (event->button.button != 1) return FALSE;
            s->dragging = TRUE;
            s->x = s->end_x = event->button.x;
            s->y = s->end_y = event->button.y;
            return TRUE;
        case GDK_MOTION_NOTIFY:
            if (s->dragging) {
                s->end_x = event->motion.x;
                s->end_y = event->motion.y;
                gtk_widget_queue_draw(overlay);
            }
            return TRUE;
        case GDK_BUTTON_RELEASE: {
            if (!s->dragging || event->button.button != 1) return FALSE;
            int max_x = gdk_pixbuf_get_width(s->screen);
            int max_y = gdk_pixbuf_get_height(s->screen);
            int x = CLAMP(MIN(s->x, (int)event->button.x) * s->scale, 0, max_x);
            int y = CLAMP(MIN(s->y, (int)event->button.y) * s->scale, 0, max_y);
            int w = CLAMP(MAX(s->x, (int)event->button.x) * s->scale, 0, max_x) - x;
            int h = CLAMP(MAX(s->y, (int)event->button.y) * s->scale, 0, max_y) - y;
            if ((gint64)w * h > 25000000) s->status = -3;
            else if (w > 1 && h > 1) {
                s->selected = gdk_pixbuf_new_subpixbuf(s->screen, x, y, w, h);
                s->status = s->selected ? 1 : -1;
            }
            break;
        }
        case GDK_KEY_PRESS:
            if (event->key.keyval != GDK_KEY_Escape) return FALSE;
            break;
        case GDK_GRAB_BROKEN:
            break;
        default:
            return FALSE;
    }
    gtk_widget_destroy(overlay);
    return TRUE;
}

static void finish_selection(GtkWidget *overlay, Selection *s) {
    g_signal_handlers_disconnect_by_data(overlay, s);
    if (s->seat) gdk_seat_ungrab(s->seat);
    g_clear_object(&s->screen);
    g_async_queue_push(s->done, s);
}

static gboolean select_area(gpointer data) {
    Selection *s = data;
    GdkWindow *root = gdk_get_default_root_window();
    int w = gdk_window_get_width(root), h = gdk_window_get_height(root);
    s->scale = gdk_window_get_scale_factor(root);
    if (w <= 0 || h <= 0 || (gint64)w * h * s->scale * s->scale > 64000000 ||
        !(s->screen = gdk_pixbuf_get_from_window(root, 0, 0, w, h))) {
        s->status = -1;
        g_async_queue_push(s->done, s);
        return G_SOURCE_REMOVE;
    }
    GtkWidget *overlay = gtk_window_new(GTK_WINDOW_POPUP);
    gtk_window_move(GTK_WINDOW(overlay), 0, 0);
    gtk_window_set_default_size(GTK_WINDOW(overlay), w, h);
    gtk_widget_add_events(overlay, GDK_BUTTON_PRESS_MASK | GDK_BUTTON_RELEASE_MASK |
        GDK_POINTER_MOTION_MASK | GDK_KEY_PRESS_MASK);
    g_signal_connect(overlay, "draw", G_CALLBACK(draw), s);
    g_signal_connect(overlay, "event", G_CALLBACK(selection_event), s);
    g_signal_connect(overlay, "destroy", G_CALLBACK(finish_selection), s);
    gtk_widget_show(overlay);
    GdkDisplay *display = gtk_widget_get_display(overlay);
    GdkSeat *seat = gdk_display_get_default_seat(display);
    g_autoptr(GdkCursor) cursor = gdk_cursor_new_from_name(display, "crosshair");
    if (gdk_seat_grab(seat, gtk_widget_get_window(overlay),
        GDK_SEAT_CAPABILITY_POINTER | GDK_SEAT_CAPABILITY_KEYBOARD, FALSE, cursor,
        NULL, NULL, NULL) != GDK_GRAB_SUCCESS) {
        s->status = -1;
        gtk_widget_destroy(overlay);
    } else s->seat = seat;
    return G_SOURCE_REMOVE;
}

static int x11_capture(Capture *out) {
    Selection s = { .done = g_async_queue_new() };
    g_idle_add(select_area, &s);
    g_async_queue_pop(s.done);
    g_async_queue_unref(s.done);
    if (s.selected) {
        if (!gdk_pixbuf_save_to_buffer(s.selected, (char **)&out->png, &out->length,
                                       "png", NULL, NULL)) s.status = -1;
        g_object_unref(s.selected);
    }
    return s.status;
}

G_DEFINE_AUTOPTR_CLEANUP_FUNC(AtspiAccessible, g_object_unref)
G_DEFINE_AUTOPTR_CLEANUP_FUNC(AtspiStateSet, g_object_unref)
G_DEFINE_AUTOPTR_CLEANUP_FUNC(AtspiDocument, g_object_unref)
G_DEFINE_AUTOPTR_CLEANUP_FUNC(AtspiText, g_object_unref)

static gboolean is_address(const char *value) {
    return value && strlen(value) <= 8192 &&
        (g_str_has_prefix(value, "https://") || g_str_has_prefix(value, "http://") ||
         g_str_has_prefix(value, "file:///") || g_path_is_absolute(value));
}

static gboolean address_label(const char *name) {
    if (!name) return FALSE;
    g_autofree char *lower = g_utf8_strdown(name, -1);
    return strstr(lower, "address and search bar") || strstr(lower, "address bar") ||
           strstr(lower, "search or enter address") || strstr(lower, "地址栏") ||
           strstr(lower, "地址和搜索") || strstr(lower, "搜索或输入网址");
}

static void find_document(AtspiAccessible *node, Capture *out, int depth, gint64 end, guint *budget) {
    if (depth > 14 || !*budget || out->reference || g_get_monotonic_time() >= end) return;
    (*budget)--;
    AtspiRole role = atspi_accessible_get_role(node, NULL);
    if (role == ATSPI_ROLE_MENU || role == ATSPI_ROLE_MENU_BAR || role == ATSPI_ROLE_PAGE_TAB ||
        role == ATSPI_ROLE_LIST || role == ATSPI_ROLE_TREE || role == ATSPI_ROLE_TABLE) return;
    g_autoptr(AtspiDocument) document = atspi_accessible_get_document_iface(node);
    if (document) {
        g_autoptr(AtspiStateSet) states = atspi_accessible_get_state_set(node);
        if (!states || !atspi_state_set_contains(states, ATSPI_STATE_SHOWING)) return;
        out->page = atspi_document_get_current_page_number(document, NULL);
        g_autoptr(GHashTable) attributes = atspi_document_get_document_attributes(document, NULL);
        const char *keys[] = {"DocURL", "URI", "URL", "uri", "url"};
        for (guint i = 0; attributes && i < G_N_ELEMENTS(keys); i++) {
            const char *url = g_hash_table_lookup(attributes, keys[i]);
            if (!is_address(url)) continue;
            out->reference = g_strdup(url);
            break;
        }
        return; // Never inspect text fields or hyperlinks inside a page.
    }
    if (role == ATSPI_ROLE_DOCUMENT_WEB || role == ATSPI_ROLE_DOCUMENT_FRAME) return;
    if (role == ATSPI_ROLE_ENTRY || role == ATSPI_ROLE_TEXT) {
        g_autofree char *name = atspi_accessible_get_name(node, NULL);
        if (!address_label(name)) return;
        g_autoptr(AtspiStateSet) states = atspi_accessible_get_state_set(node);
        if (!states || !atspi_state_set_contains(states, ATSPI_STATE_SHOWING) ||
            atspi_state_set_contains(states, ATSPI_STATE_FOCUSED)) return;
        g_autoptr(AtspiText) text = atspi_accessible_get_text_iface(node);
        if (text && atspi_text_get_character_count(text, NULL) <= 8192) {
            g_autofree char *url = atspi_text_get_text(text, 0, -1, NULL);
            if (is_address(url)) out->reference = g_steal_pointer(&url);
            else if (url && (g_str_has_prefix(url, "www.bilibili.com/video/") ||
                             g_str_has_prefix(url, "bilibili.com/video/") ||
                             g_str_has_prefix(url, "m.bilibili.com/video/")))
                out->reference = g_strconcat("https://", url, NULL);
        }
        return;
    }
    int count = atspi_accessible_get_child_count(node, NULL);
    for (int i = count - 1; i >= 0 && *budget && !out->reference && g_get_monotonic_time() < end; i--) {
        g_autoptr(AtspiAccessible) child = atspi_accessible_get_child_at_index(node, i, NULL);
        if (child) find_document(child, out, depth + 1, end, budget);
    }
}

// Some readers only expose the page number over AT-SPI. Match an exact PDF name
// against the active reader's open files. Never inspect arguments or file contents.
static char *reader_pdf(guint pid, const char *title) {
    if (!pid || !title || !*title) return NULL;
    g_autofree char *exe_path = g_strdup_printf("/proc/%u/exe", pid);
    g_autofree char *exe = g_file_read_link(exe_path, NULL);
    if (!exe) return NULL;
    g_autofree char *name = g_path_get_basename(exe);
    const char *readers[] = {"evince", "papers", "atril", "okular", "xreader", "zathura", "qpdfview", NULL};
    if (!g_strv_contains(readers, name)) return NULL;
    g_autofree char *fd_path = g_strdup_printf("/proc/%u/fd", pid);
    g_autoptr(GDir) fds = g_dir_open(fd_path, 0, NULL);
    if (!fds) return NULL;
    g_autofree char *match = NULL;
    const char *fd;
    guint count = 0;
    while ((fd = g_dir_read_name(fds))) {
        if (++count > 1024) return NULL;
        g_autofree char *file = g_build_filename(fd_path, fd, NULL);
        g_autofree char *target = g_file_read_link(file, NULL);
        if (!target || !g_path_is_absolute(target)) continue;
        g_autofree char *base = g_path_get_basename(target);
        gsize n = strlen(base);
        if (n < 5 || g_ascii_strcasecmp(base + n - 4, ".pdf") != 0) continue;
        if (!g_str_has_prefix(title, base) || (title[n] && title[n] != ' ')) continue;
        if (match && !g_str_equal(match, target)) return NULL;
        if (!match) match = g_steal_pointer(&target);
    }
    return g_steal_pointer(&match);
}

static void scan_active_window(Capture *out, gint64 end) {
    g_autoptr(AtspiAccessible) desktop = atspi_get_desktop(0);
    if (!desktop) return;
    int apps = atspi_accessible_get_child_count(desktop, NULL);
    for (int i = 0; i < apps && g_get_monotonic_time() < end; i++) {
        g_autoptr(AtspiAccessible) app = atspi_accessible_get_child_at_index(desktop, i, NULL);
        if (!app) continue;
        guint pid = atspi_accessible_get_process_id(app, NULL);
        if (pid == (guint)getpid()) continue;
        int windows = atspi_accessible_get_child_count(app, NULL);
        for (int j = 0; j < windows && g_get_monotonic_time() < end; j++) {
            g_autoptr(AtspiAccessible) window = atspi_accessible_get_child_at_index(app, j, NULL);
            if (!window) continue;
            g_autoptr(AtspiStateSet) states = atspi_accessible_get_state_set(window);
            if (states && atspi_state_set_contains(states, ATSPI_STATE_ACTIVE)) {
                out->title = atspi_accessible_get_name(window, NULL);
                guint budget = 256;
                find_document(window, out, 0, end, &budget);
                if (!out->reference) out->reference = reader_pdf(pid, out->title);
                return;
            }
        }
    }
}

static void source(Capture *out) {
    if (!atspi_is_initialized() && atspi_init() != 0) return;
    atspi_set_timeout(80, 100);
    // On the first key press the accessibility bus may still be populating its window list.
    // Retry only an empty lookup, before starting selection and within the original time budget.
    gint64 end = g_get_monotonic_time() + 450 * G_TIME_SPAN_MILLISECOND;
    scan_active_window(out, end);
    if (!out->title && !out->reference && g_get_monotonic_time() + 100 * G_TIME_SPAN_MILLISECOND < end) {
        g_usleep(80 * G_TIME_SPAN_MILLISECOND);
        scan_active_window(out, end);
    }
}

int lw_linux_capture(Capture *out) {
    source(out);
    if (x11) return x11_capture(out);
    g_autoptr(GMainContext) context = g_main_context_new();
    g_main_context_push_thread_default(context);
    int result = portal_capture(out);
    g_main_context_pop_thread_default(context);
    return result;
}
