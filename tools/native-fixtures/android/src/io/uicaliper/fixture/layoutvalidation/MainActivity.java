package io.uicaliper.fixture.layoutvalidation;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toolbar;

/**
 * Minimal anonymous Android View fixture reproducing the 5 layout and hit-target
 * scenarios compared against PR #27 (7bf52b5):
 * 1. Long header title (> 40 chars) inside android.widget.Toolbar (GAP-3)
 * 2. Large-text multi-line wrapped Buttons (> 68 dp height) (GAP-1)
 * 3. Full-bleed edge-to-edge clickable action row (100% viewport width > 0.94 vw) (GAP-2)
 * 4. Clickable row hosting a standalone 20x20 dp clickable ImageView icon (GAP-4)
 * 5. Parent-delegated clickable row hosting a non-clickable 20x20 dp ImageView icon (GAP-4 contrast)
 * Plus a standard 48 dp control baseline button.
 */
public final class MainActivity extends Activity {

    private int wrapPrimaryCount = 0;
    private int wrapSecondaryCount = 0;
    private int fullBleedCount = 0;
    private int smallIconHostCount = 0;
    private int standaloneSmallIconCount = 0;
    private int parentDelegateCount = 0;
    private int baselineCount = 0;

    private TextView counterSummary;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#F5F6F8"));
        root.setFitsSystemWindows(true);

        // 1. Long title (> 40 chars) inside Toolbar (GAP-3)
        Toolbar toolbar = new Toolbar(this);
        toolbar.setId(R.id.fixture_toolbar);
        toolbar.setBackgroundColor(Color.parseColor("#1E293B"));
        toolbar.setPadding(dp(16), dp(8), dp(16), dp(8));
        LinearLayout.LayoutParams toolbarLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(56)
        );
        root.addView(toolbar, toolbarLp);

        TextView toolbarTitle = new TextView(this);
        toolbarTitle.setId(R.id.toolbar_title);
        toolbarTitle.setText("Workspace Security Settings and Bilingual Audit View");
        toolbarTitle.setTextColor(Color.WHITE);
        toolbarTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        toolbarTitle.setMaxLines(2);
        Toolbar.LayoutParams titleLp = new Toolbar.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        titleLp.gravity = Gravity.CENTER_VERTICAL;
        toolbar.addView(toolbarTitle, titleLp);

        ScrollView scrollView = new ScrollView(this);
        scrollView.setFillViewport(true);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(0, dp(12), 0, dp(24));
        scrollView.addView(content, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        root.addView(scrollView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
        ));

        // Live independent click-counter summary
        counterSummary = new TextView(this);
        counterSummary.setId(R.id.counter_summary);
        counterSummary.setTextColor(Color.parseColor("#0F172A"));
        counterSummary.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        counterSummary.setBackground(roundedBox("#E2E8F0", "#CBD5E1", 8));
        counterSummary.setPadding(dp(12), dp(8), dp(12), dp(8));
        LinearLayout.LayoutParams summaryLp = marginParams(16, 0, 16, 12);
        content.addView(counterSummary, summaryLp);
        refreshCounters();

        // 2. Large-text multi-line wrapped Buttons (> 68 dp tall, GAP-1)
        content.addView(sectionLabel("1. Large-text wrapped buttons (GAP-1: > 68 dp)"), marginParams(16, 0, 16, 6));

        Button wrapPrimary = new Button(this);
        wrapPrimary.setId(R.id.btn_large_wrap_primary);
        wrapPrimary.setAllCaps(false);
        wrapPrimary.setText("Confirm multi-line large text primary action button");
        wrapPrimary.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        wrapPrimary.setTextColor(Color.WHITE);
        wrapPrimary.setBackground(roundedBox("#2563EB", "#1D4ED8", 10));
        wrapPrimary.setPadding(dp(16), dp(12), dp(16), dp(12));
        wrapPrimary.setMinHeight(dp(76));
        wrapPrimary.setOnClickListener(v -> {
            wrapPrimaryCount++;
            refreshCounters();
        });
        content.addView(wrapPrimary, marginParams(16, 0, 16, 10));

        Button wrapSecondary = new Button(this);
        wrapSecondary.setId(R.id.btn_large_wrap_secondary);
        wrapSecondary.setAllCaps(false);
        wrapSecondary.setText("Review wrapped secondary action with large typography");
        wrapSecondary.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        wrapSecondary.setTextColor(Color.parseColor("#0F172A"));
        wrapSecondary.setBackground(roundedBox("#FFFFFF", "#94A3B8", 10));
        wrapSecondary.setPadding(dp(16), dp(12), dp(16), dp(12));
        wrapSecondary.setMinHeight(dp(76));
        wrapSecondary.setOnClickListener(v -> {
            wrapSecondaryCount++;
            refreshCounters();
        });
        content.addView(wrapSecondary, marginParams(16, 0, 16, 14));

        // 3. Full-bleed edge-to-edge clickable action row (100% viewport width, GAP-2)
        content.addView(sectionLabel("2. Full-width edge-to-edge clickable row (GAP-2: 100% vw)"), marginParams(16, 0, 16, 6));

        LinearLayout fullBleedRow = new LinearLayout(this);
        fullBleedRow.setId(R.id.full_bleed_action_row);
        fullBleedRow.setOrientation(LinearLayout.HORIZONTAL);
        fullBleedRow.setGravity(Gravity.CENTER_VERTICAL);
        fullBleedRow.setBackgroundColor(Color.parseColor("#DBEAFE"));
        fullBleedRow.setPadding(dp(16), dp(12), dp(16), dp(12));
        fullBleedRow.setClickable(true);
        fullBleedRow.setFocusable(true);
        fullBleedRow.setOnClickListener(v -> {
            fullBleedCount++;
            refreshCounters();
        });

        TextView fullBleedLabel = new TextView(this);
        fullBleedLabel.setId(R.id.full_bleed_action_label);
        fullBleedLabel.setText("Full-width edge-to-edge clickable action row");
        fullBleedLabel.setTextColor(Color.parseColor("#1E3A8A"));
        fullBleedLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        fullBleedLabel.setClickable(false);
        fullBleedRow.addView(fullBleedLabel, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        LinearLayout.LayoutParams fullBleedLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(52)
        );
        fullBleedLp.setMargins(0, 0, 0, dp(14));
        content.addView(fullBleedRow, fullBleedLp);

        // 4. Standalone 20x20 dp clickable ImageView inside a clickable row (GAP-4)
        content.addView(sectionLabel("3. Standalone 20dp clickable icon inside clickable row (GAP-4)"), marginParams(16, 0, 16, 6));

        LinearLayout smallIconHostRow = new LinearLayout(this);
        smallIconHostRow.setId(R.id.small_icon_host_row);
        smallIconHostRow.setOrientation(LinearLayout.HORIZONTAL);
        smallIconHostRow.setGravity(Gravity.CENTER_VERTICAL);
        smallIconHostRow.setBackground(roundedBox("#FFFFFF", "#CBD5E1", 8));
        smallIconHostRow.setPadding(dp(14), dp(8), dp(14), dp(8));
        smallIconHostRow.setClickable(true);
        smallIconHostRow.setFocusable(true);
        smallIconHostRow.setOnClickListener(v -> {
            smallIconHostCount++;
            refreshCounters();
        });

        TextView smallIconHostLabel = new TextView(this);
        smallIconHostLabel.setId(R.id.small_icon_host_label);
        smallIconHostLabel.setText("Row with standalone 20dp clickable icon");
        smallIconHostLabel.setTextColor(Color.parseColor("#0F172A"));
        smallIconHostLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        smallIconHostLabel.setClickable(false);
        smallIconHostRow.addView(smallIconHostLabel, new LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1f
        ));

        ImageView standaloneSmallIcon = new ImageView(this);
        standaloneSmallIcon.setId(R.id.standalone_small_icon);
        standaloneSmallIcon.setContentDescription("Standalone small info icon");
        standaloneSmallIcon.setBackground(circleBadge("#DC2626"));
        standaloneSmallIcon.setClickable(true);
        standaloneSmallIcon.setFocusable(true);
        standaloneSmallIcon.setOnClickListener(v -> {
            standaloneSmallIconCount++;
            refreshCounters();
        });
        smallIconHostRow.addView(standaloneSmallIcon, new LinearLayout.LayoutParams(dp(20), dp(20)));
        LinearLayout.LayoutParams hostRowLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(52)
        );
        hostRowLp.setMargins(dp(16), 0, dp(16), dp(14));
        content.addView(smallIconHostRow, hostRowLp);

        // 5. Parent-delegated clickable row with non-clickable 20x20 dp icon (GAP-4 contrast)
        content.addView(sectionLabel("4. Parent-delegated row with non-clickable 20dp icon"), marginParams(16, 0, 16, 6));

        LinearLayout parentDelegateRow = new LinearLayout(this);
        parentDelegateRow.setId(R.id.parent_delegate_row);
        parentDelegateRow.setOrientation(LinearLayout.HORIZONTAL);
        parentDelegateRow.setGravity(Gravity.CENTER_VERTICAL);
        parentDelegateRow.setBackground(roundedBox("#FFFFFF", "#16A34A", 8));
        parentDelegateRow.setPadding(dp(14), dp(8), dp(14), dp(8));
        parentDelegateRow.setClickable(true);
        parentDelegateRow.setFocusable(true);
        parentDelegateRow.setOnClickListener(v -> {
            parentDelegateCount++;
            refreshCounters();
        });

        TextView parentDelegateLabel = new TextView(this);
        parentDelegateLabel.setId(R.id.parent_delegate_label);
        parentDelegateLabel.setText("Parent-delegated row with 20dp icon");
        parentDelegateLabel.setTextColor(Color.parseColor("#0F172A"));
        parentDelegateLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        parentDelegateLabel.setClickable(false);
        parentDelegateRow.addView(parentDelegateLabel, new LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1f
        ));

        ImageView delegatedSmallIcon = new ImageView(this);
        delegatedSmallIcon.setId(R.id.delegated_small_icon);
        delegatedSmallIcon.setContentDescription("Delegated small icon");
        delegatedSmallIcon.setBackground(circleBadge("#16A34A"));
        delegatedSmallIcon.setClickable(false);
        delegatedSmallIcon.setFocusable(false);
        parentDelegateRow.addView(delegatedSmallIcon, new LinearLayout.LayoutParams(dp(20), dp(20)));
        LinearLayout.LayoutParams delegateRowLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(52)
        );
        delegateRowLp.setMargins(dp(16), 0, dp(16), dp(14));
        content.addView(parentDelegateRow, delegateRowLp);

        // 6. Standard 48 dp control baseline
        content.addView(sectionLabel("5. Standard 48dp control baseline"), marginParams(16, 0, 16, 6));

        Button baselineButton = new Button(this);
        baselineButton.setId(R.id.baseline_control_button);
        baselineButton.setAllCaps(false);
        baselineButton.setText("Standard 48dp Control");
        baselineButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        baselineButton.setTextColor(Color.WHITE);
        baselineButton.setBackground(roundedBox("#334155", "#1E293B", 8));
        baselineButton.setOnClickListener(v -> {
            baselineCount++;
            refreshCounters();
        });
        LinearLayout.LayoutParams baselineLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(48)
        );
        baselineLp.setMargins(dp(16), 0, dp(16), dp(12));
        content.addView(baselineButton, baselineLp);

        setContentView(root);
    }

    private void refreshCounters() {
        counterSummary.setText(
                "Counts: wrap1=" + wrapPrimaryCount
                        + " wrap2=" + wrapSecondaryCount
                        + " full=" + fullBleedCount
                        + " hostRow=" + smallIconHostCount
                        + " smallIcon=" + standaloneSmallIconCount
                        + " parentDel=" + parentDelegateCount
                        + " base=" + baselineCount
        );
    }

    private TextView sectionLabel(String title) {
        TextView tv = new TextView(this);
        tv.setText(title);
        tv.setTextColor(Color.parseColor("#475569"));
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        return tv;
    }

    private LinearLayout.LayoutParams marginParams(int leftDp, int topDp, int rightDp, int bottomDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.setMargins(dp(leftDp), dp(topDp), dp(rightDp), dp(bottomDp));
        return lp;
    }

    private GradientDrawable roundedBox(String fillHex, String strokeHex, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.parseColor(fillHex));
        d.setStroke(dp(1), Color.parseColor(strokeHex));
        d.setCornerRadius(dp(radiusDp));
        return d;
    }

    private GradientDrawable circleBadge(String fillHex) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.OVAL);
        d.setColor(Color.parseColor(fillHex));
        return d;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
