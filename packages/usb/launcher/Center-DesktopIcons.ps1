# Built by Hari - MIT License
# Moves the named desktop shortcuts (default: PC Manager and HariAI) to the centre of the PRIMARY screen's work area, side by side.
# Uses the desktop's own folder view (IFolderView.SelectAndPositionItems), the same API Explorer uses. Other icons are never moved.
# Auto-arrange is turned off ONLY if it was on (otherwise the icons would snap back to the grid). Needs an STA thread: the launcher
# starts this script with powershell.exe -STA. Exit: 0 moved, 3 the shortcuts were not found, 1 anything else.
#   -DryRun  : read-only (reports where the icons would go)
param([string]$Names = 'HariAI,PC Manager', [switch]$DryRun, [int]$WaitSeconds = 12)
$ErrorActionPreference = 'Stop'
try {
    if ([Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') { Write-Output 'needs powershell.exe -STA'; exit 1 }
    Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class DeskIcons {
  [ComImport, Guid("85CB6900-4D95-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
  interface IShellWindows {
    int Count { get; }
    [return: MarshalAs(UnmanagedType.IDispatch)] object Item(object index);
    [return: MarshalAs(UnmanagedType.IUnknown)] object _NewEnum();
    void Register([MarshalAs(UnmanagedType.IDispatch)] object pid, int hwnd, int swClass, out int plCookie);
    void RegisterPending(int lThreadId, ref object pvarloc, ref object pvarlocRoot, int swClass, out int plCookie);
    void Revoke(int lCookie);
    void OnNavigate(int lCookie, ref object pvarLoc);
    void OnActivated(int lCookie, bool fActive);
    [return: MarshalAs(UnmanagedType.IDispatch)] object FindWindowSW(ref object pvarLoc, ref object pvarLocRoot, int swClass, out int phwnd, int swfwOptions);
  }
  [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IServiceProvider { [PreserveSig] int QueryService(ref Guid guidService, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv); }
  [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellBrowser {
    void GetWindow(out IntPtr h); void ContextSensitiveHelp(bool f);
    void InsertMenusSB(IntPtr a, IntPtr b); void SetMenuSB(IntPtr a, IntPtr b, IntPtr c); void RemoveMenusSB(IntPtr a);
    void SetStatusTextSB(IntPtr a); void EnableModelessSB(bool f); void TranslateAcceleratorSB(IntPtr a, short b);
    void BrowseObject(IntPtr a, uint b); void GetViewStateStream(uint a, out IntPtr b); void GetControlWindow(uint a, out IntPtr b);
    void SendControlMsg(uint a, uint b, IntPtr c, IntPtr d, out IntPtr e);
    void QueryActiveShellView([MarshalAs(UnmanagedType.IUnknown)] out object ppshv);
  }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [ComImport, Guid("cde725b0-ccc9-4519-917e-325d72fab4ce"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFolderView {
    void GetCurrentViewMode(out uint m); void SetCurrentViewMode(uint m);
    void GetFolder(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    void Item(int i, out IntPtr ppidl); void ItemCount(uint flags, out int c);
    void Items(uint flags, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    void GetSelectionMarkedItem(out int i); void GetFocusedItem(out int i);
    void GetItemPosition(IntPtr pidl, out POINT pt); void GetSpacing(ref POINT pt); void GetDefaultSpacing(out POINT pt);
    [PreserveSig] int GetAutoArrange();
    void SelectItem(int i, uint flags);
    void SelectAndPositionItems(uint cidl, [MarshalAs(UnmanagedType.LPArray)] IntPtr[] apidl, [MarshalAs(UnmanagedType.LPArray)] POINT[] apt, uint flags);
  }
  [ComImport, Guid("1af3a467-214f-4298-908e-06b03e0b39f9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFolderView2 {
    void GetCurrentViewMode(out uint m); void SetCurrentViewMode(uint m);
    void GetFolder(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    void Item(int i, out IntPtr ppidl); void ItemCount(uint flags, out int c);
    void Items(uint flags, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    void GetSelectionMarkedItem(out int i); void GetFocusedItem(out int i);
    void GetItemPosition(IntPtr pidl, out POINT pt); void GetSpacing(ref POINT pt); void GetDefaultSpacing(out POINT pt);
    [PreserveSig] int GetAutoArrange();
    void SelectItem(int i, uint flags);
    void SelectAndPositionItems(uint cidl, IntPtr[] apidl, POINT[] apt, uint flags);
    void SetGroupBy(IntPtr key, bool asc); void GetGroupBy(IntPtr key, out bool asc);
    void SetViewProperty(IntPtr pidl, IntPtr key, IntPtr v); void GetViewProperty(IntPtr pidl, IntPtr key, IntPtr v);
    void SetTileViewProperties(IntPtr pidl, string s); void SetExtendedTileViewProperties(IntPtr pidl, string s);
    void SetText(int what, string s);
    void SetCurrentFolderFlags(uint mask, uint flags); void GetCurrentFolderFlags(out uint flags);
  }
  [ComImport, Guid("000214E6-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellFolder {
    void ParseDisplayName(IntPtr h, IntPtr b, [MarshalAs(UnmanagedType.LPWStr)] string name, out uint eaten, out IntPtr pidl, ref uint attrs);
    void EnumObjects(IntPtr h, uint f, out IntPtr e); void BindToObject(IntPtr p, IntPtr b, ref Guid r, out IntPtr o);
    void BindToStorage(IntPtr p, IntPtr b, ref Guid r, out IntPtr o); [PreserveSig] int CompareIDs(IntPtr l, IntPtr a, IntPtr b);
    void CreateViewObject(IntPtr h, ref Guid r, out IntPtr o); void GetAttributesOf(uint c, IntPtr a, ref uint f);
    void GetUIObjectOf(IntPtr h, uint c, IntPtr a, ref Guid r, IntPtr res, out IntPtr o);
    void GetDisplayNameOf(IntPtr pidl, uint flags, IntPtr strret);
  }
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int StrRetToBuf(IntPtr pstr, IntPtr pidl, System.Text.StringBuilder buf, int cch);
  [DllImport("ole32.dll")] static extern void CoTaskMemFree(IntPtr p);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  // Without this, Windows hands a non-DPI-aware process scaled-down coordinates and the icons land in the wrong place.
  public static void MakeDpiAware() { try { SetProcessDPIAware(); } catch { } }

  static IFolderView Desktop() {
    var sw = (IShellWindows)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39")));
    object loc = 0x0000; object root = Type.Missing; int hwnd;
    object disp = sw.FindWindowSW(ref loc, ref root, 8 /*SWC_DESKTOP*/, out hwnd, 1 /*SWFO_NEEDDISPATCH*/);
    var sp = (IServiceProvider)disp;
    Guid sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), iid = typeof(IShellBrowser).GUID; object o;
    int hr = sp.QueryService(ref sid, ref iid, out o); if (hr != 0) throw new COMException("QueryService", hr);
    object view; ((IShellBrowser)o).QueryActiveShellView(out view);
    return (IFolderView)view;
  }

  // The icon's display name as Explorer shows it ("PC Manager", or "PC Manager.lnk" when file extensions are shown).
  static bool Matches(string shown, string want) {
    return string.Equals(shown, want, StringComparison.OrdinalIgnoreCase) || string.Equals(shown, want + ".lnk", StringComparison.OrdinalIgnoreCase);
  }

  // Names that are on the desktop right now (read-only). Used to wait until Explorer has picked up the new shortcuts.
  public static int CountFound(string[] names) {
    var fv = Desktop(); Guid iidSF = typeof(IShellFolder).GUID; object sfo; fv.GetFolder(ref iidSF, out sfo); var sf = (IShellFolder)sfo;
    int count; fv.ItemCount(2 /*SVGIO_ALLVIEW*/, out count); int hits = 0;
    foreach (var want in names) {
      for (int i = 0; i < count; i++) {
        IntPtr pidl; fv.Item(i, out pidl);
        IntPtr strret = Marshal.AllocCoTaskMem(272);
        sf.GetDisplayNameOf(pidl, 0, strret);
        var buf = new System.Text.StringBuilder(260); StrRetToBuf(strret, pidl, buf, 260); Marshal.FreeCoTaskMem(strret);
        CoTaskMemFree(pidl);
        if (Matches(buf.ToString(), want)) { hits++; break; }
      }
    }
    return hits;
  }

  // Returns a report; moves ONLY the named items so they sit side by side, centred at (cx, cy). Sets Found to how many it located.
  public static int Found;
  public static string Center(string[] names, int cx, int cy, bool dry) {
    var fv = Desktop(); var sb = new System.Text.StringBuilder();
    Guid iidSF = typeof(IShellFolder).GUID; object sfo; fv.GetFolder(ref iidSF, out sfo); var sf = (IShellFolder)sfo;
    int count; fv.ItemCount(2 /*SVGIO_ALLVIEW*/, out count);
    POINT spacing; fv.GetDefaultSpacing(out spacing); if (spacing.X < 40) spacing.X = 76; if (spacing.Y < 40) spacing.Y = 90;
    var found = new System.Collections.Generic.List<IntPtr>(); var order = new System.Collections.Generic.List<string>();
    foreach (var want in names) {
      for (int i = 0; i < count; i++) {
        IntPtr pidl; fv.Item(i, out pidl);
        IntPtr strret = Marshal.AllocCoTaskMem(272);
        sf.GetDisplayNameOf(pidl, 0 /*SHGDN_NORMAL*/, strret);
        var buf = new System.Text.StringBuilder(260); StrRetToBuf(strret, pidl, buf, 260); Marshal.FreeCoTaskMem(strret);
        if (Matches(buf.ToString(), want)) { found.Add(pidl); order.Add(want); break; }
        CoTaskMemFree(pidl);
      }
    }
    Found = found.Count;
    sb.AppendLine("icons on desktop: " + count + "; found: " + string.Join(", ", order.ToArray()));
    int auto = fv.GetAutoArrange(); sb.AppendLine("auto-arrange was: " + (auto == 0 ? "on" : "off"));
    if (found.Count == 0) return sb.ToString();
    int total = found.Count * spacing.X; int x0 = cx - total / 2;
    var pts = new POINT[found.Count];
    for (int k = 0; k < found.Count; k++) { pts[k].X = x0 + k * spacing.X; pts[k].Y = cy - spacing.Y / 2; }
    sb.AppendLine("target top-left: " + pts[0].X + "," + pts[0].Y + " spacing " + spacing.X + "x" + spacing.Y);
    if (!dry) {
      if (auto == 0) { ((IFolderView2)fv).SetCurrentFolderFlags(0x1 /*FWF_AUTOARRANGE*/, 0); sb.AppendLine("turned auto-arrange off so the icons stay put"); }
      fv.SelectAndPositionItems((uint)found.Count, found.ToArray(), pts, 0x4 /*SVSI_POSITIONITEM*/);
      sb.AppendLine("moved " + found.Count + " icon(s)");
    }
    foreach (var p in found) CoTaskMemFree(p);
    return sb.ToString();
  }
}
'@
    [DeskIcons]::MakeDpiAware()
    $want = @($Names.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    # a fresh install: give Explorer a few seconds to show the new shortcuts
    $deadline = (Get-Date).AddSeconds($WaitSeconds)
    while ([DeskIcons]::CountFound($want) -lt 1 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $cx = [int]($wa.Left + $wa.Width / 2); $cy = [int]($wa.Top + $wa.Height / 2)
    "screen work area: $($wa.Width)x$($wa.Height), centre $cx,$cy"
    [DeskIcons]::Center($want, $cx, $cy, [bool]$DryRun)
    if ([DeskIcons]::Found -lt 1) { exit 3 }
    exit 0
} catch { Write-Output ("error: " + $_.Exception.Message); exit 1 }
