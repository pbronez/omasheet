import OmasheetKit
import UIKit

/// The open file: the web grid under a bar with undo and redo.
final class SheetViewController: UIViewController {
    private let document: SheetDocument
    private let grid = WebGrid()
    private let banner = UIStackView(), bannerText = UILabel()
    private var theirs: UIButton!
    private lazy var undoButton = button("arrow.uturn.backward", "Undo") { [weak self] in self?.run("undo") }
    private lazy var redoButton = button("arrow.uturn.forward", "Redo") { [weak self] in self?.run("redo") }

    init(_ document: SheetDocument) {
        self.document = document
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        build()
        grid.onEdited = { [weak self] in self?.document.edited($0) }
        grid.onUndoState = { [weak self] in self?.undoButton.isEnabled = $0; self?.redoButton.isEnabled = $1 }
        document.onReplaced = { [weak self] in self?.open($0) }
        document.onConflict = { [weak self] in self?.showConflict() }
        document.onProblem = { [weak self] in self?.show("Not saved. \($0)", choices: false) }
        document.hasNewWork = { [weak self] in self?.grid.hasNewWork == true }
        NotificationCenter.default.addObserver(self, selector: #selector(activated), name: UIScene.didActivateNotification, object: nil)
        open(document.text)
    }

    // The grid cancels its taps, so WebKit doesn't do this by itself, and iOS
    // then keeps the keyboard closed when a tap starts an edit.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        grid.view.becomeFirstResponder()
    }

    private func open(_ text: String) {
        banner.isHidden = true
        undoButton.isEnabled = false
        redoButton.isEnabled = false
        grid.open(text, folder: document.fileURL.deletingLastPathComponent())
    }

    private func run(_ command: String) { Task { await grid.run(command) } }
    @objc func runBench() { run("bench") }
    @objc private func activated() { document.lookOutside() }

    private func close() {
        Task {
            await grid.finish()
            if document.hasUnsavedChanges, document.conflict == nil { await document.save(to: document.fileURL, for: .forOverwriting) }
            if document.conflict != nil { showConflict(); return }
            await document.close()
            dismiss(animated: true)
        }
    }

    // MARK: Changes from outside

    private func showConflict() {
        switch document.conflict {
        case .changed: show("Another program changed this file, and you have changes too. Nothing has been overwritten.", choices: true)
        case .missing: show("This file was moved or deleted. Your changes are not saved.", choices: false)
        case .unreadable(let why): show("This file can't be read, so it was not saved over. \(why)", choices: false)
        case nil: banner.isHidden = true
        }
    }

    private func show(_ text: String, choices: Bool) {
        bannerText.text = text
        theirs.isHidden = !choices
        banner.isHidden = false
    }

    // MARK: Layout

    private func button(_ symbol: String, _ label: String, _ act: @escaping () -> Void) -> UIBarButtonItem {
        let item = UIBarButtonItem(primaryAction: UIAction(title: label, image: UIImage(systemName: symbol)) { _ in act() })
        item.accessibilityLabel = label
        return item
    }

    private func build() {
        view.backgroundColor = .systemBackground
        title = document.localizedName
        navigationItem.leftBarButtonItem = UIBarButtonItem(primaryAction: UIAction(title: "Files") { [weak self] _ in self?.close() })
        navigationItem.rightBarButtonItems = [redoButton, undoButton]

        theirs = UIButton(configuration: .bordered(), primaryAction: UIAction(title: "Use Theirs") { [weak self] _ in self?.document.useTheirs() })
        let mine = UIButton(configuration: .bordered(), primaryAction: UIAction(title: "Keep Mine") { [weak self] _ in
            guard let self, let shown = document.conflict else { return }
            banner.isHidden = true
            // The engine may still be working out the edit to keep.
            Task { await self.grid.finish(); self.document.keepMine(over: shown) }
        })
        bannerText.numberOfLines = 0
        bannerText.font = .preferredFont(forTextStyle: .footnote)
        for part in [bannerText, theirs!, mine] { banner.addArrangedSubview(part) }
        banner.spacing = 8
        banner.isLayoutMarginsRelativeArrangement = true
        banner.directionalLayoutMargins = .init(top: 6, leading: 12, bottom: 6, trailing: 12)
        banner.isHidden = true

        let all = UIStackView(arrangedSubviews: [banner, grid.view])
        all.axis = .vertical
        all.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(all)
        NSLayoutConstraint.activate([
            all.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            all.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            all.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            // The page's own bar then sits on the keyboard.
            all.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])
    }
}
