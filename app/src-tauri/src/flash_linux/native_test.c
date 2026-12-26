// Run with a private session bus and Xvfb. The fixture sends synthetic input to its own X server.
// cc native_test.c $(pkg-config --cflags --libs gtk+-3.0 atspi-2 x11 xtst) -o /tmp/lw-flash-test
// env -u WAYLAND_DISPLAY XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 NO_AT_BRIDGE=1 dbus-run-session -- xvfb-run -a /tmp/lw-flash-test
#include "native.c"
#include <X11/extensions/XTest.h>

static int pressed;
static void event(int code) {
    if (code == 2) pressed++;
}

static gboolean input(gpointer user) {
    GdkDisplay *display = gdk_display_get_default();
    Display *dpy = gdk_x11_display_get_xdisplay(display);
    if (user) {
        KeyCode esc = XKeysymToKeycode(dpy, XK_Escape);
        XTestFakeKeyEvent(dpy, esc, True, CurrentTime);
        XTestFakeKeyEvent(dpy, esc, False, CurrentTime);
    } else {
        int scale = gdk_window_get_scale_factor(gdk_get_default_root_window());
        XTestFakeMotionEvent(dpy, 0, 390 * scale, 100 * scale, CurrentTime);
        XTestFakeButtonEvent(dpy, 1, True, CurrentTime);
        XTestFakeMotionEvent(dpy, 0, 10 * scale, 20 * scale, CurrentTime);
        XTestFakeButtonEvent(dpy, 1, False, CurrentTime);
    }
    XFlush(dpy);
    return G_SOURCE_REMOVE;
}

static gboolean wait_overlay(gpointer user) {
    GList *windows = gtk_window_list_toplevels();
    gboolean found = FALSE;
    for (GList *p = windows; p; p = p->next) {
        if (gtk_widget_get_visible(p->data) && gtk_window_get_window_type(p->data) == GTK_WINDOW_POPUP)
            found = TRUE;
    }
    g_list_free(windows);
    if (!found) return G_SOURCE_CONTINUE;
    g_timeout_add(50, input, user);
    return G_SOURCE_REMOVE;
}

static gboolean quit(gpointer user) {
    gtk_main_quit();
    return G_SOURCE_REMOVE;
}

static gpointer test_capture(gpointer user) {
    Capture shot = {0};
    g_timeout_add(20, wait_overlay, NULL);
    g_assert_cmpint(lw_linux_capture(&shot), ==, 1);
    g_autoptr(GInputStream) stream = g_memory_input_stream_new_from_data(shot.png, shot.length, NULL);
    g_autoptr(GdkPixbuf) area = gdk_pixbuf_new_from_stream(stream, NULL, NULL);
    g_assert_nonnull(area);
    int scale = GPOINTER_TO_INT(user);
    g_assert_cmpint(gdk_pixbuf_get_width(area), ==, 380 * scale);
    g_assert_cmpint(gdk_pixbuf_get_height(area), ==, 80 * scale);
    g_autoptr(GSubprocess) ocr = g_subprocess_new(G_SUBPROCESS_FLAGS_STDIN_PIPE | G_SUBPROCESS_FLAGS_STDOUT_PIPE,
        NULL, "tesseract", "stdin", "stdout", "-l", "chi_sim+eng", NULL);
    if (ocr) {
        g_autoptr(GBytes) png = g_bytes_new_static(shot.png, shot.length);
        g_autoptr(GBytes) text = NULL;
        g_assert_true(g_subprocess_communicate(ocr, png, NULL, &text, NULL, NULL));
        g_assert_true(g_subprocess_get_successful(ocr));
        g_assert_nonnull(g_strstr_len(g_bytes_get_data(text, NULL), g_bytes_get_size(text), "LABWEAVE"));
        g_print("OCR OK\n");
    }
    lw_linux_clear(&shot);
    Capture cancelled = {0};
    g_timeout_add(20, wait_overlay, GINT_TO_POINTER(1));
    g_assert_cmpint(lw_linux_capture(&cancelled), ==, 0);
    g_assert_null(cancelled.png);
    lw_linux_clear(&cancelled);
    g_idle_add(quit, NULL);
    return NULL;
}

static gboolean paint(GtkWidget *widget, cairo_t *cr, gpointer user) {
    cairo_set_source_rgb(cr, 1, 1, 1);
    cairo_paint(cr);
    cairo_set_source_rgb(cr, 0, 0, 0);
    cairo_select_font_face(cr, "DejaVu Sans", CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_BOLD);
    cairo_set_font_size(cr, 45);
    cairo_move_to(cr, 28, 75);
    cairo_show_text(cr, "LABWEAVE");
    return TRUE;
}

static gboolean simulate_shortcut(gpointer user) {
    Display *dpy = gdk_x11_display_get_xdisplay(gdk_display_get_default());
    KeySym keys[] = { XK_Control_L, XK_Shift_L, XK_a };
    for (int i = 0; i < 3; i++) XTestFakeKeyEvent(dpy, XKeysymToKeycode(dpy, keys[i]), True, CurrentTime);
    for (int i = 2; i >= 0; i--) XTestFakeKeyEvent(dpy, XKeysymToKeycode(dpy, keys[i]), False, CurrentTime);
    XFlush(dpy);
    return G_SOURCE_REMOVE;
}

static gboolean run_capture(gpointer user) {
    g_assert_cmpint(pressed, ==, 1);
    g_print("X11 Ctrl+Shift+A OK\n");
    g_thread_unref(g_thread_new("test", test_capture, user));
    return G_SOURCE_REMOVE;
}


#define TEST_SESSION DESKTOP_PATH "/session/test"
#define TEST_REQUEST DESKTOP_PATH "/request/test"
#define TEST_URI "file:///tmp/virtual%20screen.png"
static GDBusConnection *portal;
static int screenshots;

static void fake_request(GDBusConnection *bus, const char *sender, const char *path, const char *interface,
                         const char *method, GVariant *input, GDBusMethodInvocation *invocation, gpointer data) {
    GVariantBuilder result;
    g_variant_builder_init(&result, G_VARIANT_TYPE_VARDICT);
    guint code = 0;
    if (g_str_equal(method, "CreateSession")) {
        g_variant_builder_add(&result, "{sv}", "session_handle", g_variant_new_string(TEST_SESSION));
    } else if (g_str_equal(method, "BindShortcuts")) {
        g_autoptr(GVariant) list = g_variant_get_child_value(input, 1);
        g_assert_true(has_binding(list));
        g_autoptr(GVariant) entry = g_variant_get_child_value(list, 0);
        g_autoptr(GVariant) options = g_variant_get_child_value(entry, 1);
        const char *trigger;
        g_assert_true(g_variant_lookup(options, "preferred_trigger", "&s", &trigger));
        g_assert_cmpstr(trigger, ==, "CTRL+SHIFT+a");
        g_variant_builder_add(&result, "{sv}", "shortcuts", list);
    } else {
        g_autoptr(GVariant) options = g_variant_get_child_value(input, 1);
        guint target;
        gboolean interactive;
        g_assert_true(g_variant_lookup(options, "target", "u", &target));
        g_assert_cmpuint(target, ==, 4);
        g_assert_true(g_variant_lookup(options, "interactive", "b", &interactive));
        g_assert_true(interactive);
        if (!screenshots++) g_variant_builder_add(&result, "{sv}", "uri", g_variant_new_string(TEST_URI));
        else code = 1;
    }
    // Deliberately send Response first to exercise the early-signal race.
    g_dbus_connection_emit_signal(bus, sender, TEST_REQUEST, "org.freedesktop.portal.Request", "Response",
        g_variant_new("(ua{sv})", code, &result), NULL);
    g_dbus_method_invocation_return_value(invocation, g_variant_new("(o)", TEST_REQUEST));
}

static GVariant *fake_property(GDBusConnection *bus, const char *sender, const char *path, const char *interface,
                               const char *property, GError **error, gpointer user) {
    return g_variant_new_uint32(g_str_equal(property, "version") ? 3 : 7);
}

static void portal_event(int code) {
    if (code == 1) {
        g_dbus_connection_emit_signal(portal, NULL, DESKTOP_PATH, SHORTCUTS, "Activated",
            g_variant_new("(osta{sv})", TEST_SESSION, SHORTCUT_ID, (guint64)42, NULL), NULL);
    } else if (code == 2) {
        Capture shot = {0}, cancel = {0};
        g_assert_cmpint(portal_capture(&shot), ==, 1);
        g_assert_cmpstr(shot.portal_uri, ==, TEST_URI);
        lw_linux_clear(&shot);
        g_assert_cmpint(portal_capture(&cancel), ==, 0);
        lw_linux_clear(&cancel);
        g_dbus_connection_emit_signal(portal, NULL, TEST_SESSION, "org.freedesktop.portal.Session",
            "Closed", g_variant_new("(a{sv})", NULL), NULL);
    } else g_idle_add(quit, NULL);
}

static void test_portal(void) {
    const char *xml =
        "<node><interface name='" SHORTCUTS "'>"
        "<method name='CreateSession'><arg type='a{sv}'/><arg direction='out' type='o'/></method>"
        "<method name='BindShortcuts'><arg type='o'/><arg type='a(sa{sv})'/><arg type='s'/>"
        "<arg type='a{sv}'/><arg direction='out' type='o'/></method></interface>"
        "<interface name='" SCREENSHOT "'>"
        "<property name='version' type='u' access='read'/>"
        "<property name='AvailableTargets' type='u' access='read'/>"
        "<method name='Screenshot'><arg type='s'/><arg type='a{sv}'/>"
        "<arg direction='out' type='o'/></method></interface></node>";
    g_autoptr(GDBusNodeInfo) info = g_dbus_node_info_new_for_xml(xml, NULL);
    GDBusInterfaceVTable vtable = { .method_call = fake_request, .get_property = fake_property };
    portal = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    g_assert_nonnull(portal);
    g_autoptr(GVariant) name = g_dbus_connection_call_sync(portal, "org.freedesktop.DBus", "/org/freedesktop/DBus",
        "org.freedesktop.DBus", "RequestName", g_variant_new("(su)", DESKTOP, 4u),
        G_VARIANT_TYPE("(u)"), 0, 1000, NULL, NULL);
    guint result;
    g_variant_get(name, "(u)", &result);
    g_assert_cmpuint(result, ==, 1);
    for (int i = 0; i < 2; i++)
        g_assert_cmpuint(g_dbus_connection_register_object(portal, DESKTOP_PATH, info->interfaces[i],
            &vtable, NULL, NULL, NULL), !=, 0);
    notify = portal_event;
    GThread *test = g_thread_new("portal", portal_worker, NULL);
    gtk_main();
    g_thread_join(test);
    g_assert_cmpint(screenshots, ==, 2);
    g_object_unref(portal);
    g_print("Portal shortcut, area request, early response and cancellation OK (test service)\n");
}

#define VIDEO "www.bilibili.com/video/BV1DJd7YEEdj/?p=2&t=78"

static void browser_fixture(void) {
    GtkWidget *window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    gtk_window_set_title(GTK_WINDOW(window), "LabWeave test browser");
    GtkWidget *box = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
    GtkWidget *entry = gtk_entry_new();
    gtk_entry_set_text(GTK_ENTRY(entry), VIDEO);
    atk_object_set_name(gtk_widget_get_accessible(entry), "Address and search bar");
    GtkWidget *button = gtk_button_new_with_label("Press");
    gtk_container_add(GTK_CONTAINER(window), box);
    gtk_container_add(GTK_CONTAINER(box), entry);
    gtk_container_add(GTK_CONTAINER(box), button);
    gtk_widget_show_all(window);
    gtk_widget_grab_focus(button);
    GdkWindow *w = gtk_widget_get_window(window);
    XSetInputFocus(GDK_WINDOW_XDISPLAY(w), GDK_WINDOW_XID(w), RevertToPointerRoot, CurrentTime);
    gtk_main();
}

static void test_source(const char *self) {
    g_autoptr(GSubprocessLauncher) launcher = g_subprocess_launcher_new(G_SUBPROCESS_FLAGS_NONE);
    g_subprocess_launcher_unsetenv(launcher, "NO_AT_BRIDGE");
    g_autoptr(GSubprocess) fixture = g_subprocess_launcher_spawn(launcher, NULL, self, "--browser", NULL);
    g_assert_nonnull(fixture);
    Capture shot = {0};
    for (guint i = 0; i < 35 && !shot.reference; i++) {
        g_usleep(100000);
        while (g_main_context_iteration(NULL, FALSE)) {}
        lw_linux_clear(&shot);
        shot = (Capture){0};
        source(&shot);
    }
    g_subprocess_force_exit(fixture);
    g_subprocess_wait(fixture, NULL, NULL);
    g_assert_cmpstr(shot.title, ==, "LabWeave test browser");
    g_assert_cmpstr(shot.reference, ==, "https://" VIDEO);
    lw_linux_clear(&shot);
    g_print("AT-SPI active address bar OK (GTK test browser)\n");
}

int main(int argc, char **argv) {
    gboolean fixture = argc == 2 && !g_strcmp0(argv[1], "--browser");
    if (!g_getenv("XAUTHORITY") || !strstr(g_getenv("XAUTHORITY"), "xvfb-run.") ||
        !g_getenv("DBUS_SESSION_BUS_ADDRESS") || (!fixture && !g_getenv("NO_AT_BRIDGE"))) {
        g_printerr("Requires isolated xvfb-run, dbus-run-session and NO_AT_BRIDGE=1.\n");
        return 1;
    }
    gtk_init(&argc, &argv);
    alarm(15);
    if (fixture) {
        browser_fixture();
        return 0;
    }
    g_assert_cmpint(lw_linux_install(event), ==, 1);
    GtkWidget *window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    gtk_window_move(GTK_WINDOW(window), 0, 0);
    gtk_window_set_default_size(GTK_WINDOW(window), 420, 130);
    g_signal_connect(window, "draw", G_CALLBACK(paint), NULL);
    gtk_widget_show(window);
    g_timeout_add(100, simulate_shortcut, NULL);
    g_timeout_add(400, run_capture, GINT_TO_POINTER(gtk_widget_get_scale_factor(window)));
    gtk_main();
    g_print("X11 area and Escape OK\n");
    if (g_getenv("LABWEAVE_TEST_ATSPI")) test_source(argv[0]);
    test_portal();
    return 0;
}
